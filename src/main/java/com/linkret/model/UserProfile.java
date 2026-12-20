package com.linkret.model;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.Table;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.time.Instant;
import java.time.LocalTime;
import java.util.UUID;

@Entity
@Table(name = "user_profiles")
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class UserProfile {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    @Column(name = "email", nullable = false, unique = true, length = 255)
    private String email;

    @Column(name = "push_subscription_json", columnDefinition = "TEXT")
    private String pushSubscriptionJson;

    @Builder.Default
    @Column(name = "digest_time", nullable = false)
    private LocalTime digestTime = LocalTime.of(20, 0);

    @Builder.Default
    @Column(name = "digest_days", nullable = false, length = 64)
    private String digestDays = "SUN";

    @Builder.Default
    @Column(name = "timezone", nullable = false, length = 64)
    private String timezone = "Asia/Kolkata";

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @PrePersist
    void onCreate() {
        if (this.createdAt == null) {
            this.createdAt = Instant.now();
        }
        if (this.digestTime == null) {
            this.digestTime = LocalTime.of(20, 0);
        }
        if (this.digestDays == null || this.digestDays.isBlank()) {
            this.digestDays = "SUN";
        }
        if (this.timezone == null || this.timezone.isBlank()) {
            this.timezone = "Asia/Kolkata";
        }
    }
}
