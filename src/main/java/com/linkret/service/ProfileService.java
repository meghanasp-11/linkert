package com.linkret.service;

import com.linkret.controller.dto.PushSubscriptionRequest;
import com.linkret.controller.dto.UpdateProfileRequest;
import com.linkret.model.UserProfile;
import com.linkret.repository.UserProfileRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.DateTimeException;
import java.time.LocalTime;
import java.time.ZoneId;

@Service
@RequiredArgsConstructor
public class ProfileService {

    public static final String DEFAULT_DEMO_EMAIL = "demo@linkret.local";
    public static final String DEFAULT_TIMEZONE = "Asia/Kolkata";
    public static final String DEFAULT_DIGEST_DAYS = "SUN";
    public static final LocalTime DEFAULT_DIGEST_TIME = LocalTime.of(20, 0);

    private final UserProfileRepository userProfileRepository;

    @Transactional
    public UserProfile getOrCreateDefaultProfile() {
        return userProfileRepository.findByEmail(DEFAULT_DEMO_EMAIL)
                .orElseGet(() -> {
                    try {
                        return userProfileRepository.save(UserProfile.builder()
                                .email(DEFAULT_DEMO_EMAIL)
                                .digestTime(DEFAULT_DIGEST_TIME)
                                .digestDays(DEFAULT_DIGEST_DAYS)
                                .timezone(DEFAULT_TIMEZONE)
                                .build());
                    } catch (DataIntegrityViolationException ex) {
                        // Another concurrent request inserted the profile first; fetch it.
                        return userProfileRepository.findByEmail(DEFAULT_DEMO_EMAIL)
                                .orElseThrow(() -> new IllegalStateException(
                                        "Profile could not be created or found for " + DEFAULT_DEMO_EMAIL, ex));
                    }
                });
    }

    @Transactional
    public UserProfile updateProfile(UpdateProfileRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("Request body is required");
        }

        UserProfile profile = getOrCreateDefaultProfile();

        if (request.digestTime() != null) {
            profile.setDigestTime(request.digestTime());
        }

        if (request.digestDays() != null) {
            String days = request.digestDays().trim();
            if (days.isEmpty()) {
                throw new IllegalArgumentException("digestDays must not be blank");
            }
            profile.setDigestDays(days);
        }

        if (request.timezone() != null) {
            String tz = request.timezone().trim();
            if (tz.isEmpty()) {
                throw new IllegalArgumentException("timezone must not be blank");
            }
            try {
                ZoneId.of(tz);
            } catch (DateTimeException ex) {
                throw new IllegalArgumentException("Invalid timezone: " + tz);
            }
            profile.setTimezone(tz);
        }

        return userProfileRepository.save(profile);
    }

    @Transactional
    public UserProfile savePushSubscription(PushSubscriptionRequest request) {
        if (request == null || request.pushSubscriptionJson() == null || request.pushSubscriptionJson().isBlank()) {
            throw new IllegalArgumentException("pushSubscriptionJson is required");
        }

        UserProfile profile = getOrCreateDefaultProfile();
        profile.setPushSubscriptionJson(request.pushSubscriptionJson().trim());
        return userProfileRepository.save(profile);
    }
}
