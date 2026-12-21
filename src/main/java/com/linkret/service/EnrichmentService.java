package com.linkret.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.linkret.model.Link;
import com.linkret.repository.LinkRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.net.InetAddress;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.UnknownHostException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@Service
@RequiredArgsConstructor
@Slf4j
public class EnrichmentService {

    private static final Duration SCRAPE_TIMEOUT = Duration.ofSeconds(5);
    private static final Duration GEMINI_TIMEOUT = Duration.ofSeconds(10);
    private static final String USER_AGENT = "Mozilla/5.0 (compatible; LinkRetBot/1.0; +https://linkret.local)";
    private static final Set<String> ALLOWED_TAGS = Set.of(
            "Core Java", "Spring Boot", "JVM Internals", "Concurrency",
            "Java 21", "Testing", "Build Tools", "General"
    );
    private static final Pattern JSON_OBJECT = Pattern.compile("\\{.*\\}", Pattern.DOTALL);
    private static final Pattern MODEL_NAME = Pattern.compile("[A-Za-z0-9._-]+");
    private static final Pattern YOUTUBE_ID = Pattern.compile("[A-Za-z0-9_-]{6,20}");
    private static final String DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";
    private static final String DEFAULT_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com";

    private final LinkRepository linkRepository;
    private final LinkEnrichmentWriter enrichmentWriter;
    private final ObjectMapper objectMapper;

    @Value("${linkret.gemini.api-key:}")
    private String geminiApiKey;

    @Value("${linkret.gemini.model:" + DEFAULT_GEMINI_MODEL + "}")
    private String geminiModel;

    @Value("${linkret.gemini.base-url:" + DEFAULT_GEMINI_BASE_URL + "}")
    private String geminiBaseUrl;

    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(5))
            .followRedirects(HttpClient.Redirect.NORMAL)
            .build();

    @Async("enrichmentExecutor")
    public void enrichLinkAsync(UUID linkId) {
        if (linkId == null) {
            return;
        }
        // The async worker is fired after commit, but retry briefly in case of clock/scheduling races.
        Optional<Link> optionalLink = Optional.empty();
        for (int attempt = 0; attempt < 3 && optionalLink.isEmpty(); attempt++) {
            if (attempt > 0) {
                try {
                    Thread.sleep(100L * attempt);
                } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                    return;
                }
            }
            optionalLink = linkRepository.findById(linkId);
        }
        if (optionalLink.isEmpty()) {
            log.warn("Enrichment skipped: link not found id={}", linkId);
            return;
        }

        Link snapshot = optionalLink.get();
        String url = snapshot.getUrl();
        String platform = snapshot.getPlatform();
        String existingTopic = snapshot.getTopicTag();
        String existingTitle = snapshot.getTitle();

        try {
            ScrapedMetadata metadata = scrapeMetadata(url);
            String bestTitle = firstNonBlank(metadata.title(), existingTitle);
            Classification classification = classify(url, bestTitle, platform);
            enrichmentWriter.apply(
                    linkId,
                    trimTo(metadata.title(), 500),
                    metadata.thumbnailUrl(),
                    classification.topicTag(),
                    classification.estDurationMins()
            );
            log.info("Enriched link id={} platform={} topicTag={} estDurationMins={} titlePresent={}",
                    linkId,
                    platform,
                    classification.topicTag(),
                    classification.estDurationMins(),
                    metadata.title() != null && !metadata.title().isBlank());
        } catch (Exception ex) {
            // Never let enrichment failures impact capture or crash the executor thread.
            log.warn("Enrichment failed for link id={}: {}", linkId, ex.toString());
            try {
                Classification fallback = heuristicClassification(url, firstNonBlank(existingTitle, null), platform);
                enrichmentWriter.apply(linkId, null, null, fallback.topicTag(), fallback.estDurationMins());
            } catch (Exception saveEx) {
                log.warn("Enrichment fallback save failed for link id={}: {}", linkId, saveEx.toString());
            }
        }
    }

    private ScrapedMetadata scrapeMetadata(String url) {
        if (url == null || url.isBlank()) {
            return new ScrapedMetadata(null, null);
        }
        String youtubeThumb = youtubeThumbnail(url);
        if (!isSafeRemoteUrl(url)) {
            log.info("Metadata scrape skipped for non-public url={}", url);
            return new ScrapedMetadata(null, youtubeThumb);
        }
        try {
            Document doc = Jsoup.connect(url)
                    .userAgent(USER_AGENT)
                    .timeout((int) SCRAPE_TIMEOUT.toMillis())
                    .maxBodySize(512 * 1024)
                    .followRedirects(true)
                    .ignoreHttpErrors(true)
                    .get();

            String title = firstNonBlank(
                    metaContent(doc, "meta[property=og:title]"),
                    metaContent(doc, "meta[name=twitter:title]"),
                    doc.title()
            );

            // Only real preview images are useful as cards. Avoid favicons (especially data: icons).
            String thumbnail = resolveThumbnailUrl(
                    firstNonBlank(
                            metaContent(doc, "meta[property=og:image]"),
                            metaContent(doc, "meta[property=og:image:url]"),
                            metaContent(doc, "meta[property=og:image:secure_url]"),
                            metaContent(doc, "meta[name=twitter:image]")
                    ),
                    doc.baseUri(),
                    url
            );
            if (thumbnail == null) {
                thumbnail = youtubeThumb;
            }

            return new ScrapedMetadata(normalizeBlank(title), thumbnail);
        } catch (IOException ex) {
            // Common for Instagram/YouTube or blocked sites; this is expected.
            log.info("Metadata scrape skipped for url={}: {}", url, ex.toString());
            return new ScrapedMetadata(null, youtubeThumb);
        } catch (RuntimeException ex) {
            log.info("Metadata scrape skipped for url={}: {}", url, ex.toString());
            return new ScrapedMetadata(null, youtubeThumb);
        }
    }

    private boolean isSafeRemoteUrl(String url) {
        try {
            URI uri = new URI(url);
            String scheme = uri.getScheme();
            String host = uri.getHost();
            if (scheme == null || host == null || host.isBlank()) {
                return false;
            }
            if (!scheme.equalsIgnoreCase("http") && !scheme.equalsIgnoreCase("https")) {
                return false;
            }
            String lowerHost = host.toLowerCase(Locale.ROOT);
            if (lowerHost.equals("localhost")
                    || lowerHost.endsWith(".localhost")
                    || lowerHost.endsWith(".local")
                    || lowerHost.endsWith(".internal")) {
                return false;
            }
            InetAddress[] addresses = InetAddress.getAllByName(host);
            if (addresses.length == 0) {
                return false;
            }
            for (InetAddress address : addresses) {
                if (isNonPublicAddress(address)) {
                    return false;
                }
            }
            return true;
        } catch (URISyntaxException | UnknownHostException ex) {
            return false;
        } catch (RuntimeException ex) {
            return false;
        }
    }

    private boolean isNonPublicAddress(InetAddress address) {
        if (address.isAnyLocalAddress()
                || address.isLoopbackAddress()
                || address.isLinkLocalAddress()
                || address.isSiteLocalAddress()
                || address.isMulticastAddress()) {
            return true;
        }
        byte[] raw = address.getAddress();
        if (raw.length == 4) {
            int first = raw[0] & 0xff;
            int second = raw[1] & 0xff;
            // 0.0.0.0/8 and carrier-grade NAT 100.64.0.0/10
            if (first == 0) return true;
            if (first == 100 && second >= 64 && second <= 127) return true;
        } else if (raw.length == 16) {
            int first = raw[0] & 0xff;
            // IPv6 unique local addresses fc00::/7
            if ((first & 0xfe) == 0xfc) return true;
        }
        return false;
    }

    private String resolveThumbnailUrl(String raw, String baseUri, String pageUrl) {
        String candidate = normalizeBlank(raw);
        if (candidate == null) {
            return null;
        }
        String lower = candidate.toLowerCase(Locale.ROOT);
        if (lower.startsWith("data:") || lower.startsWith("blob:") || lower.startsWith("javascript:")) {
            return null;
        }
        try {
            String base = (baseUri != null && !baseUri.isBlank()) ? baseUri : pageUrl;
            URI resolved = new URI(base).resolve(candidate.replace(" ", "%20"));
            String scheme = resolved.getScheme();
            if (scheme == null || (!scheme.equalsIgnoreCase("http") && !scheme.equalsIgnoreCase("https"))) {
                return null;
            }
            if (resolved.getHost() == null || resolved.getHost().isBlank()) {
                return null;
            }
            String out = resolved.toString();
            return out.length() <= 2048 ? out : null;
        } catch (URISyntaxException | IllegalArgumentException ex) {
            return null;
        }
    }

    private String youtubeThumbnail(String url) {
        try {
            URI uri = new URI(url);
            String host = uri.getHost();
            if (host == null) {
                return null;
            }
            String h = host.toLowerCase(Locale.ROOT);
            String id = null;
            if (h.equals("youtu.be") || h.endsWith(".youtu.be")) {
                id = firstPathSegment(uri.getPath());
            } else if (h.equals("youtube.com") || h.endsWith(".youtube.com")) {
                String path = uri.getPath() == null ? "" : uri.getPath();
                String[] segments = path.split("/");
                if (path.startsWith("/shorts/") || path.startsWith("/embed/") || path.startsWith("/live/")) {
                    id = segments.length > 2 ? segments[2] : null;
                } else if (uri.getQuery() != null) {
                    for (String pair : uri.getQuery().split("&")) {
                        if (pair.startsWith("v=")) {
                            id = pair.substring(2);
                            break;
                        }
                    }
                }
            }
            if (id != null && YOUTUBE_ID.matcher(id).matches()) {
                return "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg";
            }
        } catch (URISyntaxException | RuntimeException ex) {
            return null;
        }
        return null;
    }

    private String firstPathSegment(String path) {
        if (path == null || path.isBlank() || path.equals("/")) {
            return null;
        }
        String cleaned = path.startsWith("/") ? path.substring(1) : path;
        int slash = cleaned.indexOf('/');
        return slash >= 0 ? cleaned.substring(0, slash) : cleaned;
    }

    private String metaContent(Document doc, String cssQuery) {
        var el = doc.selectFirst(cssQuery);
        if (el == null) {
            return null;
        }
        String content = el.hasAttr("content") ? el.attr("content") : el.attr("href");
        return normalizeBlank(content);
    }

    private Classification classify(String url, String title, String platform) {
        Classification heuristic = heuristicClassification(url, title, platform);
        if (geminiApiKey == null || geminiApiKey.isBlank()) {
            return heuristic;
        }
        try {
            return classifyWithGemini(url, title, platform).orElse(heuristic);
        } catch (Exception ex) {
            log.warn("Gemini classification failed, using heuristics: {}", ex.toString());
            return heuristic;
        }
    }

    private Optional<Classification> classifyWithGemini(String url, String title, String platform) throws Exception {
        String safeTitle = title == null ? "" : title;
        String prompt = "Classify this saved link for a Java developer reading library. "
                + "Return ONLY a compact JSON object with keys topicTag and estDurationMins. "
                + "topicTag must be one of: Core Java, Spring Boot, JVM Internals, Concurrency, Java 21, Testing, Build Tools, General. "
                + "estDurationMins must be an integer (2 for short/reel, 5 for article, 15 for typical video, 30 for long tutorial). "
                + "URL: " + url + "\n"
                + "Platform: " + (platform == null ? "web" : platform) + "\n"
                + "Title: " + safeTitle;

        ObjectNode requestJson = objectMapper.createObjectNode();
        requestJson.set("contents", objectMapper.createArrayNode()
                .add(objectMapper.createObjectNode()
                        .set("parts", objectMapper.createArrayNode()
                                .add(objectMapper.createObjectNode().put("text", prompt)))));
        ObjectNode generationConfig = requestJson.putObject("generationConfig");
        generationConfig.put("temperature", 0);
        generationConfig.put("responseMimeType", "application/json");
        String requestBody = objectMapper.writeValueAsString(requestJson);

        String model = (geminiModel == null || geminiModel.isBlank()) ? DEFAULT_GEMINI_MODEL : geminiModel.trim();
        if (!MODEL_NAME.matcher(model).matches()) {
            model = DEFAULT_GEMINI_MODEL;
        }
        String endpoint = resolveGeminiBaseUrl() + "/v1beta/models/" + model + ":generateContent";

        HttpRequest request = HttpRequest.newBuilder()
                .uri(URI.create(endpoint))
                .timeout(GEMINI_TIMEOUT)
                .header("Content-Type", "application/json")
                .header("x-goog-api-key", geminiApiKey.trim())
                .POST(HttpRequest.BodyPublishers.ofString(requestBody))
                .build();

        HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
        if (response.statusCode() / 100 != 2) {
            log.warn("Gemini API non-2xx status={} body={}", response.statusCode(), abbreviate(response.body(), 300));
            return Optional.empty();
        }

        JsonNode root = objectMapper.readTree(response.body());
        String text = root.path("candidates").path(0).path("content").path("parts").path(0).path("text").asText("");
        if (text.isBlank()) {
            return Optional.empty();
        }
        return parseClassificationJson(text);
    }

    private String resolveGeminiBaseUrl() {
        String base = geminiBaseUrl == null ? "" : geminiBaseUrl.trim();
        if (!base.startsWith("https://") && !base.startsWith("http://")) {
            return DEFAULT_GEMINI_BASE_URL;
        }
        while (base.endsWith("/")) {
            base = base.substring(0, base.length() - 1);
        }
        return base.isBlank() ? DEFAULT_GEMINI_BASE_URL : base;
    }

    private Optional<Classification> parseClassificationJson(String text) {
        try {
            String candidate = text.trim();
            Matcher matcher = JSON_OBJECT.matcher(candidate);
            if (matcher.find()) {
                candidate = matcher.group();
            }
            JsonNode node = objectMapper.readTree(candidate);
            String topic = normalizeTopic(node.path("topicTag").asText(null));
            Integer mins = node.hasNonNull("estDurationMins") && node.path("estDurationMins").canConvertToInt()
                    ? node.path("estDurationMins").asInt()
                    : null;
            if (mins != null && (mins < 1 || mins > 600)) {
                mins = null;
            }
            if (topic == null && mins == null) {
                return Optional.empty();
            }
            return Optional.of(new Classification(topic, mins));
        } catch (Exception ex) {
            log.warn("Could not parse Gemini response as classification JSON: {}", abbreviate(text, 200));
            return Optional.empty();
        }
    }

    private Classification heuristicClassification(String url, String title, String platform) {
        String lowerUrl = url == null ? "" : url.toLowerCase(Locale.ROOT);
        String lowerTitle = title == null ? "" : title.toLowerCase(Locale.ROOT);
        String p = platform == null ? detectPlatformFromUrl(url) : platform.toLowerCase(Locale.ROOT);

        int mins;
        if (lowerUrl.contains("/shorts/") || lowerUrl.contains("/reel/") || lowerUrl.contains("/reels/") || lowerUrl.contains("instagram.com/reel")) {
            mins = 2;
        } else if ("youtube".equals(p) || lowerUrl.contains("youtube.com/watch") || lowerUrl.contains("youtu.be/")) {
            mins = 15;
        } else if ("instagram".equals(p)) {
            mins = 2;
        } else {
            mins = 5;
        }

        String topic = "General";
        String haystack = lowerUrl + " " + lowerTitle;
        if (containsAny(haystack, "spring boot", "springboot", "spring-boot", "spring.io", "spring framework",
                "spring mvc", "spring data", "spring security", "webflux", "actuator", "spring cloud")) {
            topic = "Spring Boot";
        } else if (containsAny(haystack, "thread", "concurrency", "virtual thread", "executor",
                "completablefuture", "reactive", "jep 444", "jep 425", "synchronized", "lock-free", "forkjoin")) {
            topic = "Concurrency";
        } else if (containsAny(haystack, "jvm", "garbage collection", "garbage collector", "classloader",
                "bytecode", "graal", "heap", "jit", "memory model", "profiling", "jmh", "java flight recorder", "gc ")) {
            topic = "JVM Internals";
        } else if (containsAny(haystack, "java 21", "java21", "jdk 21", "jdk21", "pattern matching",
                "sealed class", "sealed interface", "record class", "records", "text block", "structured concurrency")) {
            topic = "Java 21";
        } else if (containsAny(haystack, "junit", "mockito", "testcontainers", "assertj", "testing", "tdd",
                "integration test", "unit test", "rest assured")) {
            topic = "Testing";
        } else if (containsAny(haystack, "maven", "gradle", "jlink", "jpackage", "jbang", "build tool",
                "dependency management", "pom.xml", "build.gradle")) {
            topic = "Build Tools";
        } else if (containsAny(haystack, "java", "jdk", "jre", "oracle", "openjdk", "collections", "stream api",
                "lambda", "generics", "javadoc", "core java", "oop")) {
            topic = "Core Java";
        }

        return new Classification(topic, mins);
    }

    private boolean containsAny(String haystack, String... needles) {
        for (String needle : needles) {
            if (haystack.contains(needle)) {
                return true;
            }
        }
        return false;
    }

    private String detectPlatformFromUrl(String url) {
        try {
            URI uri = new URI(url);
            String host = uri.getHost();
            if (host == null) return "web";
            String h = host.toLowerCase(Locale.ROOT);
            if (h.equals("youtube.com") || h.endsWith(".youtube.com") || h.equals("youtu.be")) return "youtube";
            if (h.equals("instagram.com") || h.endsWith(".instagram.com") || h.equals("instagr.am")) return "instagram";
            return "web";
        } catch (URISyntaxException e) {
            return "web";
        }
    }

    private String normalizeTopic(String topic) {
        if (topic == null || topic.isBlank()) {
            return null;
        }
        String cleaned = topic.trim();
        for (String allowed : ALLOWED_TAGS) {
            if (allowed.equalsIgnoreCase(cleaned)) {
                return allowed;
            }
        }
        // common aliases, normalised into Java-focused topics
        String lower = cleaned.toLowerCase(Locale.ROOT);
        if (lower.contains("spring") || lower.contains("webflux") || lower.contains("actuator")) return "Spring Boot";
        if (lower.contains("thread") || lower.contains("concurren") || lower.contains("reactive")) return "Concurrency";
        if (lower.contains("jvm") || lower.contains("garbage") || lower.contains("bytecode")
                || lower.contains("classloader") || lower.contains("graal") || lower.contains("gc")) return "JVM Internals";
        if (lower.contains("java 21") || lower.contains("jdk 21") || lower.contains("pattern matching")
                || lower.contains("sealed") || lower.contains("record")) return "Java 21";
        if (lower.contains("test") || lower.contains("junit") || lower.contains("mockito")) return "Testing";
        if (lower.contains("maven") || lower.contains("gradle") || lower.contains("build")) return "Build Tools";
        if (lower.contains("core java") || lower.equals("java") || lower.contains("jdk")
                || lower.contains("collections") || lower.contains("stream") || lower.contains("lambda")) return "Core Java";
        return "General";
    }

    private String firstNonBlank(String... values) {
        if (values == null) return null;
        for (String value : values) {
            if (value != null && !value.isBlank()) {
                return value.trim();
            }
        }
        return null;
    }

    private String normalizeBlank(String value) {
        if (value == null) return null;
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private String trimTo(String value, int max) {
        if (value == null) return null;
        return value.length() <= max ? value : value.substring(0, max);
    }

    private String abbreviate(String value, int max) {
        if (value == null) return "";
        String normalized = value.replaceAll("\\s+", " ").trim();
        return normalized.length() <= max ? normalized : normalized.substring(0, max) + "...";
    }

    private record ScrapedMetadata(String title, String thumbnailUrl) {}

    private record Classification(String topicTag, Integer estDurationMins) {}
}
