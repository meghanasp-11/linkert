package com.linkret.controller;

import com.linkret.controller.dto.PushSubscriptionRequest;
import com.linkret.controller.dto.UpdateProfileRequest;
import com.linkret.model.UserProfile;
import com.linkret.service.ProfileService;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

@RestController
@RequestMapping("/api/profile")
@RequiredArgsConstructor
public class ProfileController {

    private final ProfileService profileService;

    @Value("${linkret.vapid.public-key:}")
    private String vapidPublicKey;

    @GetMapping
    public UserProfile getProfile() {
        return profileService.getOrCreateDefaultProfile();
    }

    @PutMapping
    public UserProfile updateProfile(@RequestBody UpdateProfileRequest request) {
        return profileService.updateProfile(request);
    }

    @PostMapping("/push-subscription")
    public UserProfile savePushSubscription(@RequestBody PushSubscriptionRequest request) {
        return profileService.savePushSubscription(request);
    }

    @GetMapping("/push-config")
    public Map<String, Object> pushConfig() {
        boolean configured = vapidPublicKey != null && !vapidPublicKey.isBlank();
        return Map.of(
                "vapidPublicKey", configured ? vapidPublicKey : "",
                "configured", configured
        );
    }
}
