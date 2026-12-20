package com.linkret.service;

import com.linkret.controller.dto.CreateLinkRequest;
import com.linkret.model.Link;
import com.linkret.model.LinkStatus;
import com.linkret.model.UserProfile;
import com.linkret.repository.LinkRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.net.URI;
import java.net.URISyntaxException;
import java.time.DateTimeException;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.temporal.ChronoUnit;
import java.time.temporal.TemporalAdjusters;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class LinkService {

    private static final LocalTime TONIGHT_REMIND_TIME = LocalTime.of(20, 0);
    private static final LocalTime WEEKEND_REMIND_TIME = LocalTime.of(10, 0);
    private static final String DEFAULT_TOPIC_TAG = "General";
    private static final int DEFAULT_EST_DURATION_MINS = 5;

    private final LinkRepository linkRepository;
    private final ProfileService profileService;
    private final EnrichmentService enrichmentService;

    @Transactional
    public Link createLink(CreateLinkRequest request) {
        if (request == null || request.url() == null || request.url().isBlank()) {
            throw new IllegalArgumentException("url is required");
        }

        String normalizedUrl = request.url().trim();
        URI parsedUri = parseAndValidateUrl(normalizedUrl);

        if (request.estDurationMins() != null && request.estDurationMins() < 0) {
            throw new IllegalArgumentException("estDurationMins must be >= 0");
        }

        UserProfile profile = profileService.getOrCreateDefaultProfile();
        ZoneId userZone = resolveZoneId(profile.getTimezone());
        String platform = detectPlatform(parsedUri.getHost());
        Instant remindAt = resolveRemindAt(request.alertPreset(), request.remindAt(), userZone);

        // If the user picked a specific non-General category, preserve it.
        // Otherwise use "General" as the default; enrichment will override it when it has a better guess.
        String topicTag = (request.topicTag() == null || request.topicTag().isBlank())
                ? DEFAULT_TOPIC_TAG
                : request.topicTag().trim();

        int estDurationMins = (request.estDurationMins() == null)
                ? DEFAULT_EST_DURATION_MINS
                : request.estDurationMins();

        Link link = Link.builder()
                .userId(profile.getId())
                .url(normalizedUrl)
                .platform(platform)
                .userNote(request.userNote() != null ? request.userNote().trim() : null)
                .topicTag(topicTag)
                .estDurationMins(estDurationMins)
                .status(LinkStatus.ACTIVE)
                .remindAt(remindAt)
                .snoozeCount(0)
                .build();

        Link saved = linkRepository.save(link);
        // Fire-and-forget enrichment: API returns immediately; Jsoup/Gemini run on enrichmentExecutor.
        enrichmentService.enrichLinkAsync(saved.getId());
        return saved;
    }

    @Transactional(readOnly = true)
    public List<Link> getDueLinks() {
        return linkRepository.findByStatusAndRemindAtLessThanEqualOrderByRemindAtAsc(
                LinkStatus.ACTIVE,
                Instant.now()
        );
    }

    @Transactional(readOnly = true)
    public List<Link> getMoodLinks(int maxMins) {
        if (maxMins < 0) {
            throw new IllegalArgumentException("maxMins must be >= 0");
        }
        return linkRepository.findByStatusAndEstDurationMinsLessThanEqualOrderByCreatedAtDesc(
                LinkStatus.ACTIVE,
                maxMins
        );
    }

    @Transactional(readOnly = true)
    public Map<String, List<Link>> getLibraryGroupedByTopic() {
        List<Link> links = linkRepository.findByStatusNotOrderByCreatedAtDesc(LinkStatus.ARCHIVED);
        Map<String, List<Link>> grouped = new LinkedHashMap<>();
        for (Link link : links) {
            String tag = (link.getTopicTag() == null || link.getTopicTag().isBlank())
                    ? DEFAULT_TOPIC_TAG
                    : link.getTopicTag();
            grouped.computeIfAbsent(tag, ignored -> new ArrayList<>()).add(link);
        }
        return grouped;
    }

    @Transactional
    public Link snoozeLink(UUID id, int days) {
        if (days <= 0) {
            throw new IllegalArgumentException("days must be > 0");
        }
        Link link = findLinkOrThrow(id);
        link.setRemindAt(Instant.now().plus(days, ChronoUnit.DAYS));
        link.setStatus(LinkStatus.ACTIVE);
        int currentCount = link.getSnoozeCount() != null ? link.getSnoozeCount() : 0;
        link.setSnoozeCount(currentCount + 1);
        return linkRepository.save(link);
    }

    /**
     * Reschedules a link's reminder to the given instant (used by the front-end "Snooze 5m" button).
     * Also increments snooze_count and ensures the link stays ACTIVE.
     */
    @Transactional
    public Link rescheduleReminder(UUID id, Instant newRemindAt) {
        if (newRemindAt == null) {
            throw new IllegalArgumentException("newRemindAt is required");
        }
        Link link = findLinkOrThrow(id);
        link.setRemindAt(newRemindAt);
        link.setStatus(LinkStatus.ACTIVE);
        int currentCount = link.getSnoozeCount() != null ? link.getSnoozeCount() : 0;
        link.setSnoozeCount(currentCount + 1);
        return linkRepository.save(link);
    }

    @Transactional
    public Link markDone(UUID id) {
        Link link = findLinkOrThrow(id);
        link.setStatus(LinkStatus.DONE);
        return linkRepository.save(link);
    }

    @Transactional
    public void deleteLink(UUID id) {
        Link link = findLinkOrThrow(id);
        linkRepository.delete(link);
    }

    private Link findLinkOrThrow(UUID id) {
        return linkRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("Link not found with id: " + id));
    }

    private URI parseAndValidateUrl(String url) {
        try {
            URI uri = new URI(url);
            String scheme = uri.getScheme();
            String host = uri.getHost();
            if (scheme == null || (!scheme.equalsIgnoreCase("http") && !scheme.equalsIgnoreCase("https"))) {
                throw new IllegalArgumentException("url must use http or https scheme");
            }
            if (host == null || host.isBlank()) {
                throw new IllegalArgumentException("url must include a valid host");
            }
            return uri;
        } catch (URISyntaxException ex) {
            throw new IllegalArgumentException("Invalid url: " + url);
        }
    }

    private String detectPlatform(String host) {
        String normalizedHost = host.toLowerCase(Locale.ROOT);
        if (matchesDomain(normalizedHost, "youtube.com") || matchesDomain(normalizedHost, "youtu.be")) {
            return "youtube";
        }
        if (matchesDomain(normalizedHost, "instagram.com") || matchesDomain(normalizedHost, "instagr.am")) {
            return "instagram";
        }
        return "web";
    }

    private boolean matchesDomain(String host, String domain) {
        return host.equals(domain) || host.endsWith("." + domain);
    }

    private ZoneId resolveZoneId(String timezone) {
        if (timezone == null || timezone.isBlank()) {
            return ZoneId.of(ProfileService.DEFAULT_TIMEZONE);
        }
        try {
            return ZoneId.of(timezone);
        } catch (DateTimeException ex) {
            return ZoneId.of(ProfileService.DEFAULT_TIMEZONE);
        }
    }

    private Instant resolveRemindAt(String alertPreset, Instant explicitRemindAt, ZoneId zoneId) {
        if (explicitRemindAt != null) {
            return explicitRemindAt;
        }
        if (alertPreset == null || alertPreset.isBlank()) {
            return null;
        }

        String preset = alertPreset.trim().toUpperCase(Locale.ROOT);
        ZonedDateTime now = ZonedDateTime.now(zoneId);

        return switch (preset) {
            case "TONIGHT" -> {
                ZonedDateTime tonight = now.with(TONIGHT_REMIND_TIME);
                if (!now.isBefore(tonight)) {
                    tonight = tonight.plusDays(1);
                }
                yield tonight.toInstant();
            }
            case "WEEKEND" -> {
                ZonedDateTime saturday = now.getDayOfWeek() == DayOfWeek.SATURDAY
                        && now.isBefore(now.with(WEEKEND_REMIND_TIME))
                        ? now.with(WEEKEND_REMIND_TIME)
                        : now.with(TemporalAdjusters.next(DayOfWeek.SATURDAY)).with(WEEKEND_REMIND_TIME);
                yield saturday.toInstant();
            }
            case "DIGEST" -> null;
            case "CUSTOM" -> throw new IllegalArgumentException("remindAt is required when alertPreset is CUSTOM");
            default -> throw new IllegalArgumentException(
                    "Invalid alertPreset: " + alertPreset + ". Allowed values: TONIGHT, WEEKEND, DIGEST, CUSTOM"
            );
        };
    }
}
