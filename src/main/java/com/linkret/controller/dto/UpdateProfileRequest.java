package com.linkret.controller.dto;

import java.time.LocalTime;

public record UpdateProfileRequest(
        LocalTime digestTime,
        String digestDays,
        String timezone
) {
}
