package com.linkret.controller.dto;

import java.time.Instant;

/**
 * Partial update for a saved link. Only non-null fields are applied.
 * Set clearReminder=true to remove an existing reminder without supplying a new one.
 */
public record UpdateLinkRequest(
        String userNote,
        String topicTag,
        String alertPreset,
        Instant remindAt,
        Boolean clearReminder
) {
}
