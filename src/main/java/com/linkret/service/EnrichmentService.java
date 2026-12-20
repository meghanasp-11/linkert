package com.linkret.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.linkret.model.Link;
import com.linkret.repository.LinkRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.io.IOException;
import java.net.URI;
import java.net.URISyntaxException;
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
    private static final Set<String> ALLOWED_TAGS = Set.of("ML", "DSA", "PM", "Design", "Career", "General");
    private static final Pattern JSON_OBJECT = Pattern.compile("\\{.*\\}", Pattern.DOTALL);

    private final LinkRepository linkRepository;
    private final ObjectMapper objectMapper;

    @Value("${linkret.gemini.api-key:}")
    private String geminiApiKey;

    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(5))
            .followRedirects(HttpClient.Redirect.NORMAL)
            .build();

    @Async("enrichmentExecutor")
    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.REQUIRES_NEW)
    public void enrichLinkAsync(UUID linkId) {
        if (linkId == null) {
            return;
        }
        // The calling transaction may not have committed yet. Retry briefly before giving up.
        Optional<Link> optionalLink = Optional.empty();
        for (int attempt = 0; attempt < 3 && optionalLink.isEmpty(); attempt++) {
            if (attempt > 0) {
                try { Thread.sleep(200L * attempt); } catch (InterruptedException ie) { Thread.currentThread().interrupt(); return; }
            }
            optionalLink = linkRepository.findById(linkId);
        }
        if (optionalLink.isEmpty()) {
            log.warn("Enrichment skipped: link not found id={}", linkId);
            return;
        }

        Link link = optionalLink.get();
        try {
            ScrapedMetadata metadata = scrapeMetadata(link.getUrl());
            if (metadata.title() != null && !metadata.title().isBlank()) {
                link.setTitle(trimTo(metadata.title(), 500));
            }
            if (metadata.thumbnailUrl() != null && !metadata.thumbnailUrl().isBlank()) {
                link.setThumbnailUrl(metadata.thumbnailUrl());
            }

            // Respect a user-chosen category: only override if the current tag is the default "General".
            // A specific tag (ML, DSA, PM, Design, Career, or any custom value) is kept as-is.
            boolean userChoseTopic = link.getTopicTag() != null
                    && !link.getTopicTag().isBlank()
                    && !link.getTopicTag().equalsIgnoreCase("General");
            Classification classification = classify(link.getUrl(), link.getTitle(), link.getPlatform());
            if (!userChoseTopic && classification.topicTag() != null && !classification.topicTag().isBlank()) {
                link.setTopicTag(classification.topicTag());
            }
            if (classification.estDurationMins() != null && classification.estDurationMins() >= 0) {
                link.setEstDurationMins(classification.estDurationMins());
            }
            // Ensure topicTag is never left blank (e.g. user didn't choose and classifier returned nothing).
            if (link.getTopicTag() == null || link.getTopicTag().isBlank()) {
                link.setTopicTag("General");
            }

            linkRepository.save(link);
            log.info("Enriched link id={} platform={} topicTag={} estDurationMins={} titlePresent={}",
                    link.getId(),
                    link.getPlatform(),
                    link.getTopicTag(),
                    link.getEstDurationMins(),
                    link.getTitle() != null && !link.getTitle().isBlank());
        } catch (Exception ex) {
            // Never let enrichment failures impact capture or crash the executor thread.
            log.warn("Enrichment failed for link id={}: {}", linkId, ex.toString());
            try {
                Classification fallback = heuristicClassification(link.getUrl(), link.getTitle(), link.getPlatform());
                boolean userChoseTopic = link.getTopicTag() != null
                        && !link.getTopicTag().isBlank()
                        && !link.getTopicTag().equalsIgnoreCase("General");
                if (!userChoseTopic) {
                    link.setTopicTag(fallback.topicTag());
                }
                if (link.getEstDurationMins() == null) {
                    link.setEstDurationMins(fallback.estDurationMins());
                }
                if (link.getTopicTag() == null || link.getTopicTag().isBlank()) {
                    link.setTopicTag("General");
                }
                linkRepository.save(link);
            } catch (Exception saveEx) {
                log.warn("Enrichment fallback save failed for link id={}: {}", linkId, saveEx.toString());
            }
        }
    }

    private ScrapedMetadata scrapeMetadata(String url) {
        if (url == null || url.isBlank()) {
            return new ScrapedMetadata(null, null);
        }
        try {
            Document doc = Jsoup.connect(url)
                    .userAgent(USER_AGENT)
                    .timeout((int) SCRAPE_TIMEOUT.toMillis())
                    .followRedirects(true)
                    .ignoreHttpErrors(true)
                    .get();

            String title = firstNonBlank(
                    metaContent(doc, "meta[property=og:title]"),
                    metaContent(doc, "meta[name=twitter:title]"),
                    doc.title()
            );

            String thumbnail = firstNonBlank(
                    metaContent(doc, "meta[property=og:image]"),
                    metaContent(doc, "meta[property=og:image:url]"),
                    metaContent(doc, "meta[name=twitter:image]"),
                    metaContent(doc, "link[rel=icon]")
            );

            return new ScrapedMetadata(normalizeBlank(title), normalizeBlank(thumbnail));
        } catch (IOException ex) {
            // Common for Instagram/YouTube or blocked sites; this is expected.
            log.info("Metadata scrape skipped for url={}: {}", url, ex.toString());
            return new ScrapedMetadata(null, null);
        } catch (RuntimeException ex) {
            log.info("Metadata scrape skipped for url={}: {}", url, ex.toString());
            return new ScrapedMetadata(null, null);
        }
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
        String prompt = "Classify this saved link for a personal read/watch-later app. "
                + "Return ONLY a compact JSON object with keys topicTag and estDurationMins. "
                + "topicTag must be one of: ML, DSA, PM, Design, Career, General. "
                + "estDurationMins must be an integer (2 for short/reel, 5 for article, 15 for typical video, 30 for long tutorial). "
                + "URL: " + url + "\n"
                + "Platform: " + (platform == null ? "web" : platform) + "\n"
                + "Title: " + safeTitle;

        String requestBody = objectMapper.writeValueAsString(objectMapper.createObjectNode()
                .set("contents", objectMapper.createArrayNode()
                        .add(objectMapper.createObjectNode()
                                .set("parts", objectMapper.createArrayNode()
                                        .add(objectMapper.createObjectNode().put("text", prompt))))));

        String endpoint = "https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key="
                + geminiApiKey.trim();

        HttpRequest request = HttpRequest.newBuilder()
                .uri(URI.create(endpoint))
                .timeout(GEMINI_TIMEOUT)
                .header("Content-Type", "application/json")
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
        if (containsAny(haystack, "machine learning", "deep learning", "llm", "neural", "ai ", " ml ", "ml-", "data science model")) {
            topic = "ML";
        } else if (containsAny(haystack, "leetcode", "dsa", "algorithm", "data structure", "coding interview", "dynamic programming")) {
            topic = "DSA";
        } else if (containsAny(haystack, "product manager", "product management", "roadmap", "prd", "stakeholder", "pm ")) {
            topic = "PM";
        } else if (containsAny(haystack, "design", "ux", "ui", "figma", "typography", "usability")) {
            topic = "Design";
        } else if (containsAny(haystack, "career", "resume", "interview", "salary", "job", "internship", "portfolio")) {
            topic = "Career";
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
        // common aliases
        String lower = cleaned.toLowerCase(Locale.ROOT);
        if (lower.contains("machine") || lower.equals("ai")) return "ML";
        if (lower.contains("algorithm") || lower.contains("data structure")) return "DSA";
        if (lower.contains("product")) return "PM";
        if (lower.contains("design") || lower.contains("ux") || lower.contains("ui")) return "Design";
        if (lower.contains("career") || lower.contains("job")) return "Career";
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
