package com.linkret.scheduler;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.linkret.model.Alert;
import com.linkret.model.AlertType;
import com.linkret.model.Link;
import com.linkret.model.LinkStatus;
import com.linkret.model.UserProfile;
import com.linkret.repository.AlertRepository;
import com.linkret.repository.LinkRepository;
import com.linkret.repository.UserProfileRepository;
import com.linkret.service.PushNotificationService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.time.DateTimeException;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@Component
@RequiredArgsConstructor
@Slf4j
public class AlertScheduler {

    private final LinkRepository linkRepository;
    private final AlertRepository alertRepository;
    private final UserProfileRepository userProfileRepository;
    private final PushNotificationService pushNotificationService;
    private final ObjectMapper objectMapper;

    // Run every 30s so short timers (2-3 min) fire promptly. Duplicate protection prevents re-sends.
    @Scheduled(fixedRate = 30000)
    @Transactional
    public void dispatchSmartAlerts() {
        Instant now = Instant.now();
        dispatchTimeBasedAlerts(now);
        dispatchDigestAlerts(now);
    }

    /**
     * Finds due TIME_BASED links (ACTIVE, remindAt <= now) and sends one notification per link,
     * but only if that specific link has not already been recorded in a TIME_BASED alert.
     * Works for any duration (minutes/hours/days) because it compares remindAt <= now.
     */
    void dispatchTimeBasedAlerts(Instant now) {
        List<Link> dueLinks = linkRepository.findByStatusAndRemindAtLessThanEqualOrderByRemindAtAsc(LinkStatus.ACTIVE, now);
        if (dueLinks.isEmpty()) {
            return;
        }

        // Dedupe by link + exact scheduled instant so snoozing a reminder makes it fire again.
        Map<UUID, Set<String>> alertedKeysByUser = new java.util.HashMap<>();
        for (Link link : dueLinks) {
            UUID userId = link.getUserId();
            if (userId == null || link.getId() == null) {
                continue;
            }
            alertedKeysByUser.computeIfAbsent(userId, this::loadAlertedKeys);
            Set<String> alreadyAlerted = alertedKeysByUser.get(userId);

            Instant scheduledFor = link.getRemindAt() != null ? link.getRemindAt() : now;
            String key = timeAlertKey(link.getId(), scheduledFor);
            if (alreadyAlerted.contains(key)) {
                continue;
            }

            UserProfile profile = userProfileRepository.findById(userId).orElse(null);
            String title = "Time to revisit: " + safeTitle(link);
            String body = buildTimeBasedBody(link);

            pushNotificationService.sendNotification(profile, title, body, Map.of(
                    "type", "TIME_BASED",
                    "linkId", link.getId().toString(),
                    "url", link.getUrl() == null ? "" : link.getUrl(),
                    "platform", link.getPlatform() == null ? "web" : link.getPlatform()
            ));

            Alert alert = Alert.builder()
                    .userId(userId)
                    .linkIdsJson(toJsonArray(List.of(link.getId())))
                    .alertType(AlertType.TIME_BASED)
                    .scheduledFor(link.getRemindAt() != null ? link.getRemindAt() : now)
                    .sentAt(now)
                    .build();
            alertRepository.save(alert);
            alreadyAlerted.add(key);
            log.info("Dispatched TIME_BASED alert userId={} linkId={} remindAt={}", userId, link.getId(), scheduledFor);
        }
    }

    /**
     * Bundles pending digest links into ONE DIGEST notification per user when their digest schedule is due.
     * DIGEST links are modeled as ACTIVE links with remindAt == null and alertPreset == DIGEST.
     * Records an Alert row (user+type+scheduledFor) to prevent duplicate sends for the same digest slot.
     */
    void dispatchDigestAlerts(Instant now) {
        List<UserProfile> profiles = userProfileRepository.findAll();
        for (UserProfile profile : profiles) {
            try {
                dispatchDigestForProfile(profile, now);
            } catch (Exception ex) {
                log.warn("Digest dispatch failed for userId={}: {}", profile.getId(), ex.toString());
            }
        }
    }

    private void dispatchDigestForProfile(UserProfile profile, Instant now) {
        ZoneId zoneId = resolveZoneId(profile.getTimezone());
        ZonedDateTime zonedNow = now.atZone(zoneId);
        LocalTime digestTime = profile.getDigestTime() != null ? profile.getDigestTime() : LocalTime.of(20, 0);
        Set<DayOfWeek> digestDays = parseDigestDays(profile.getDigestDays());

        if (!digestDays.contains(zonedNow.getDayOfWeek())) {
            return;
        }

        ZonedDateTime scheduledToday = zonedNow.toLocalDate().atTime(digestTime).atZone(zoneId);
        // Only send after the configured time, with a small same-day window (scheduler runs frequently).
        if (zonedNow.isBefore(scheduledToday) || zonedNow.isAfter(scheduledToday.plusMinutes(20))) {
            return;
        }

        Instant scheduledFor = scheduledToday.toInstant();
        if (alertRepository.existsByUserIdAndAlertTypeAndScheduledFor(profile.getId(), AlertType.DIGEST, scheduledFor)) {
            return; // already sent for this digest slot
        }

        List<Link> digestLinks = linkRepository
                .findByUserIdAndStatusAndRemindAtIsNullOrderByCreatedAtDesc(profile.getId(), LinkStatus.ACTIVE);
        if (digestLinks.isEmpty()) {
            return; // nothing to bundle; don't record an empty digest alert
        }

        // Only explicit DIGEST links (or legacy rows with no preset) belong in a digest.
        // Links already delivered in an earlier digest are skipped to avoid repeating them.
        Set<UUID> alreadyDigested = loadDigestedLinkIds(profile.getId());
        List<Link> bundled = new ArrayList<>();
        for (Link link : digestLinks) {
            String preset = link.getAlertPreset();
            boolean eligible = preset == null || preset.isBlank() || "DIGEST".equalsIgnoreCase(preset);
            if (eligible && !alreadyDigested.contains(link.getId())) {
                bundled.add(link);
            }
        }
        if (bundled.isEmpty()) {
            return;
        }
        List<Link> selected = bundled.size() > 5 ? bundled.subList(0, 5) : bundled;
        String title = "Your LinkRet digest (" + bundled.size() + " saved link" + (bundled.size() == 1 ? "" : "s") + ")";
        String body = buildDigestBody(selected, bundled.size());

        List<UUID> linkIds = new ArrayList<>();
        for (Link link : selected) {
            linkIds.add(link.getId());
        }

        pushNotificationService.sendNotification(profile, title, body, Map.of(
                "type", "DIGEST",
                "count", bundled.size(),
                "linkIds", linkIds.stream().map(UUID::toString).toList()
        ));

        Alert alert = Alert.builder()
                .userId(profile.getId())
                .linkIdsJson(toJsonArray(linkIds))
                .alertType(AlertType.DIGEST)
                .scheduledFor(scheduledFor)
                .sentAt(now)
                .build();
        alertRepository.save(alert);
        log.info("Sent DIGEST alert userId={} count={} scheduledFor={}", profile.getId(), bundled.size(), scheduledFor);
    }

    private Set<String> loadAlertedKeys(UUID userId) {
        Set<String> keys = new HashSet<>();
        List<Alert> alerts = alertRepository.findByUserIdAndAlertType(userId, AlertType.TIME_BASED);
        for (Alert alert : alerts) {
            long scheduledMs = alert.getScheduledFor() != null ? alert.getScheduledFor().toEpochMilli() : Long.MIN_VALUE;
            for (UUID id : parseJsonUuidArray(alert.getLinkIdsJson())) {
                keys.add(id + "@" + scheduledMs);
            }
        }
        return keys;
    }

    private String timeAlertKey(UUID linkId, Instant scheduledFor) {
        return linkId + "@" + (scheduledFor != null ? scheduledFor.toEpochMilli() : Long.MIN_VALUE);
    }

    private Set<UUID> loadDigestedLinkIds(UUID userId) {
        Set<UUID> ids = new HashSet<>();
        List<Alert> alerts = alertRepository.findByUserIdAndAlertType(userId, AlertType.DIGEST);
        for (Alert alert : alerts) {
            ids.addAll(parseJsonUuidArray(alert.getLinkIdsJson()));
        }
        return ids;
    }

    private String buildTimeBasedBody(Link link) {
        String title = safeTitle(link);
        String duration = link.getEstDurationMins() != null ? (link.getEstDurationMins() + " min") : "a few minutes";
        return title + " (" + duration + ") - saved from " + (link.getPlatform() == null ? "web" : link.getPlatform()) + ".";
    }

    private String buildDigestBody(List<Link> selected, int totalCount) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < selected.size(); i++) {
            if (i > 0) sb.append(" | ");
            Link l = selected.get(i);
            sb.append(safeTitle(l));
            if (l.getEstDurationMins() != null) {
                sb.append(" (").append(l.getEstDurationMins()).append("m)");
            }
        }
        if (totalCount > selected.size()) {
            sb.append(" +" ).append(totalCount - selected.size()).append(" more");
        }
        return sb.toString();
    }

    private String safeTitle(Link link) {
        if (link.getTitle() != null && !link.getTitle().isBlank()) {
            return trim(link.getTitle(), 80);
        }
        if (link.getUserNote() != null && !link.getUserNote().isBlank()) {
            return trim(link.getUserNote(), 80);
        }
        return trim(link.getUrl(), 80);
    }

    private String trim(String s, int max) {
        if (s == null) return "";
        return s.length() <= max ? s : s.substring(0, max - 3) + "...";
    }

    private Set<DayOfWeek> parseDigestDays(String digestDays) {
        Set<DayOfWeek> result = new HashSet<>();
        if (digestDays == null || digestDays.isBlank()) {
            result.add(DayOfWeek.SUNDAY);
            return result;
        }
        String[] parts = digestDays.split("[,\\s]+");
        for (String part : parts) {
            if (part == null || part.isBlank()) continue;
            String token = part.trim().toUpperCase(Locale.ROOT);
            DayOfWeek day = switch (token) {
                case "MON", "MONDAY" -> DayOfWeek.MONDAY;
                case "TUE", "TUES", "TUESDAY" -> DayOfWeek.TUESDAY;
                case "WED", "WEDNESDAY" -> DayOfWeek.WEDNESDAY;
                case "THU", "THUR", "THURS", "THURSDAY" -> DayOfWeek.THURSDAY;
                case "FRI", "FRIDAY" -> DayOfWeek.FRIDAY;
                case "SAT", "SATURDAY" -> DayOfWeek.SATURDAY;
                case "SUN", "SUNDAY" -> DayOfWeek.SUNDAY;
                case "DAILY" -> null; // handled below
                default -> null;
            };
            if ("DAILY".equals(token)) {
                result.addAll(List.of(DayOfWeek.values()));
                return result;
            }
            if (day != null) {
                result.add(day);
            }
        }
        if (result.isEmpty()) {
            result.add(DayOfWeek.SUNDAY);
        }
        return result;
    }

    private ZoneId resolveZoneId(String timezone) {
        if (timezone == null || timezone.isBlank()) {
            return ZoneId.of("Asia/Kolkata");
        }
        try {
            return ZoneId.of(timezone);
        } catch (DateTimeException ex) {
            return ZoneId.of("Asia/Kolkata");
        }
    }

    private String toJsonArray(List<UUID> ids) {
        try {
            return objectMapper.writeValueAsString(ids);
        } catch (JsonProcessingException e) {
            return "[]";
        }
    }

    private List<UUID> parseJsonUuidArray(String json) {
        List<UUID> ids = new ArrayList<>();
        if (json == null || json.isBlank()) {
            return ids;
        }
        try {
            var node = objectMapper.readTree(json);
            if (node.isArray()) {
                for (var item : node) {
                    String v = item.asText(null);
                    if (v != null) {
                        try {
                            ids.add(UUID.fromString(v));
                        } catch (IllegalArgumentException ignored) {
                            // skip malformed entry
                        }
                    }
                }
            }
        } catch (Exception ignored) {
            // tolerate legacy/bad data
        }
        return ids;
    }
}
