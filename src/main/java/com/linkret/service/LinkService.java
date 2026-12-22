package com.linkret.service;

import com.linkret.controller.dto.CreateLinkRequest;
import com.linkret.controller.dto.UpdateLinkRequest;
import com.linkret.model.Link;
import com.linkret.model.LinkStatus;
import com.linkret.model.UserProfile;
import com.linkret.repository.LinkRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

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
    private static final int MAX_URL_LENGTH = 2048;
    private static final int MAX_NOTE_LENGTH = 500;
    private static final int MAX_TOPIC_LENGTH = 100;

    private final LinkRepository linkRepository;
    private final ProfileService profileService;
    private final EnrichmentService enrichmentService;

    @Transactional
    public Link createLink(CreateLinkRequest request) {
        if (request == null || request.url() == null || request.url().isBlank()) {
            throw new IllegalArgumentException("url is required");
        }

        String normalizedUrl = request.url().trim();
        if (normalizedUrl.length() > MAX_URL_LENGTH) {
            throw new IllegalArgumentException("url must be at most " + MAX_URL_LENGTH + " characters");
        }
        URI parsedUri = parseAndValidateUrl(normalizedUrl);

        if (request.estDurationMins() != null && request.estDurationMins() < 0) {
            throw new IllegalArgumentException("estDurationMins must be >= 0");
        }

        String userNote = normalizeNote(request.userNote());
        boolean topicLocked = request.topicTag() != null && !request.topicTag().isBlank();
        String topicTag = normalizeTopic(request.topicTag());
        UserProfile profile = profileService.getOrCreateDefaultProfile();
        ZoneId userZone = resolveZoneId(profile.getTimezone());
        String platform = detectPlatform(parsedUri.getHost());
        Reminder reminder = resolveReminder(request.alertPreset(), request.remindAt(), userZone);

        int estDurationMins = (request.estDurationMins() == null)
                ? DEFAULT_EST_DURATION_MINS
                : request.estDurationMins();

        Link link = Link.builder()
                .userId(profile.getId())
                .url(normalizedUrl)
                .platform(platform)
                .userNote(userNote)
                .topicTag(topicTag)
                .topicLocked(topicLocked)
                .estDurationMins(estDurationMins)
                .status(LinkStatus.ACTIVE)
                .remindAt(reminder.remindAt())
                .alertPreset(reminder.preset())
                .snoozeCount(0)
                .build();

        Link saved = linkRepository.save(link);
        scheduleEnrichmentAfterCommit(saved.getId());
        return saved;
    }

    /**
     * Runs enrichment only after the creating transaction commits so the async worker
     * always sees the committed row and can never write stale entity state back.
     */
    private void scheduleEnrichmentAfterCommit(UUID linkId) {
        if (linkId == null) {
            return;
        }
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    enrichmentService.enrichLinkAsync(linkId);
                }
            });
        } else {
            enrichmentService.enrichLinkAsync(linkId);
        }
    }

    @Transactional
    public Link updateLink(UUID id, UpdateLinkRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("Request body is required");
        }
        Link link = findLinkOrThrow(id);

        if (request.userNote() != null) {
            link.setUserNote(normalizeNote(request.userNote()));
        }
        if (request.topicTag() != null) {
            if (request.topicTag().isBlank()) {
                link.setTopicTag(DEFAULT_TOPIC_TAG);
                link.setTopicLocked(false);
            } else {
                link.setTopicTag(normalizeTopic(request.topicTag()));
                link.setTopicLocked(true);
            }
        }

        if (Boolean.TRUE.equals(request.clearReminder())) {
            link.setRemindAt(null);
            link.setAlertPreset("NONE");
        } else if (request.alertPreset() != null && !request.alertPreset().isBlank()) {
            UserProfile profile = profileService.getOrCreateDefaultProfile();
            Reminder reminder = resolveReminder(
                    request.alertPreset(),
                    request.remindAt(),
                    resolveZoneId(profile.getTimezone())
            );
            link.setRemindAt(reminder.remindAt());
            link.setAlertPreset(reminder.preset());
        } else if (request.remindAt() != null) {
            link.setRemindAt(request.remindAt());
            link.setAlertPreset("CUSTOM");
        }

        return linkRepository.save(link);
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

    /**
     * The active library only. Completed (DONE) and archived links are intentionally excluded
     * so marking a link as done actually removes it from the reading list.
     */
    @Transactional(readOnly = true)
    public Map<String, List<Link>> getLibraryGroupedByTopic() {
        return getLibraryGroupedByTopic(LinkStatus.ACTIVE);
    }

    @Transactional(readOnly = true)
    public Map<String, List<Link>> getLibraryGroupedByTopic(LinkStatus status) {
        List<Link> links = linkRepository.findByStatusOrderByCreatedAtDesc(status);
        Map<String, List<Link>> grouped = new LinkedHashMap<>();
        for (Link link : links) {
            String tag = (link.getTopicTag() == null || link.getTopicTag().isBlank())
                    ? DEFAULT_TOPIC_TAG
                    : link.getTopicTag();
            grouped.computeIfAbsent(tag, ignored -> new ArrayList<>()).add(link);
        }
        return grouped;
    }

    @Transactional(readOnly = true)
    public List<Link> getLinksByStatus(LinkStatus status) {
        return linkRepository.findByStatusOrderByCreatedAtDesc(status);
    }

    @Transactional(readOnly = true)
    public List<Link> getLinksByStatus(String rawStatus) {
        return getLinksByStatus(parseStatus(rawStatus));
    }

    public LinkStatus parseStatus(String rawStatus) {
        if (rawStatus == null || rawStatus.isBlank()) {
            return LinkStatus.ACTIVE;
        }
        try {
            return LinkStatus.valueOf(rawStatus.trim().toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException(
                    "Invalid status: " + rawStatus + ". Allowed values: ACTIVE, SNOOZED, DONE, ARCHIVED");
        }
    }

    @Transactional
    public Link snoozeLink(UUID id, int days) {
        if (days <= 0) {
            throw new IllegalArgumentException("days must be > 0");
        }
        Link link = findLinkOrThrow(id);
        link.setRemindAt(Instant.now().plus(days, ChronoUnit.DAYS));
        link.setAlertPreset("CUSTOM");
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
        link.setAlertPreset("CUSTOM");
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
    public Link restoreLink(UUID id) {
        Link link = findLinkOrThrow(id);
        link.setStatus(LinkStatus.ACTIVE);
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

    private String normalizeNote(String raw) {
        if (raw == null) {
            return null;
        }
        String trimmed = raw.trim();
        if (trimmed.length() > MAX_NOTE_LENGTH) {
            throw new IllegalArgumentException("userNote must be at most " + MAX_NOTE_LENGTH + " characters");
        }
        return trimmed.isEmpty() ? null : trimmed;
    }

    private String normalizeTopic(String raw) {
        if (raw == null || raw.isBlank()) {
            return DEFAULT_TOPIC_TAG;
        }
        String trimmed = raw.trim();
        if (trimmed.length() > MAX_TOPIC_LENGTH) {
            throw new IllegalArgumentException("topicTag must be at most " + MAX_TOPIC_LENGTH + " characters");
        }
        return trimmed;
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

    private Reminder resolveReminder(String alertPreset, Instant explicitRemindAt, ZoneId zoneId) {
        if (alertPreset == null || alertPreset.isBlank()) {
            return explicitRemindAt != null
                    ? new Reminder(explicitRemindAt, "CUSTOM")
                    : new Reminder(null, "NONE");
        }

        String preset = alertPreset.trim().toUpperCase(Locale.ROOT);
        ZonedDateTime now = ZonedDateTime.now(zoneId);

        return switch (preset) {
            case "NONE" -> new Reminder(null, "NONE");
            case "DIGEST" -> new Reminder(null, "DIGEST");
            case "CUSTOM" -> {
                if (explicitRemindAt == null) {
                    throw new IllegalArgumentException("remindAt is required when alertPreset is CUSTOM");
                }
                yield new Reminder(explicitRemindAt, "CUSTOM");
            }
            case "TONIGHT" -> {
                ZonedDateTime tonight = now.with(TONIGHT_REMIND_TIME);
                if (!now.isBefore(tonight)) {
                    tonight = tonight.plusDays(1);
                }
                yield new Reminder(explicitRemindAt != null ? explicitRemindAt : tonight.toInstant(), "TONIGHT");
            }
            case "WEEKEND" -> {
                ZonedDateTime saturday = now.getDayOfWeek() == DayOfWeek.SATURDAY
                        && now.isBefore(now.with(WEEKEND_REMIND_TIME))
                        ? now.with(WEEKEND_REMIND_TIME)
                        : now.with(TemporalAdjusters.next(DayOfWeek.SATURDAY)).with(WEEKEND_REMIND_TIME);
                yield new Reminder(explicitRemindAt != null ? explicitRemindAt : saturday.toInstant(), "WEEKEND");
            }
            default -> throw new IllegalArgumentException(
                    "Invalid alertPreset: " + alertPreset
                            + ". Allowed values: NONE, TONIGHT, WEEKEND, DIGEST, CUSTOM"
            );
        };
    }

    private record Reminder(Instant remindAt, String preset) {
    }
}
