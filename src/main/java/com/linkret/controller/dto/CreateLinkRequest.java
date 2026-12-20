package com.linkret.controller.dto;

import java.time.Instant;

public record CreateLinkRequest(
        String url,
        String userNote,
        String alertPreset,
        Instant remindAt,
        String topicTag,
        Integer estDurationMins
) {
}
