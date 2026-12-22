package com.linkret.model;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.PrePersist;
import jakarta.persistence.Table;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import org.hibernate.annotations.DynamicUpdate;

import java.time.Instant;
import java.util.UUID;

@Entity
@Table(
        name = "links",
        indexes = {
                @Index(name = "idx_links_status_remind_at", columnList = "status, remind_at"),
                @Index(name = "idx_links_status_duration", columnList = "status, est_duration_mins"),
                @Index(name = "idx_links_user_status", columnList = "user_id, status"),
                @Index(name = "idx_links_created_at", columnList = "created_at")
        }
)
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
@DynamicUpdate
public class Link {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    @Column(name = "user_id", nullable = false)
    private UUID userId;

    @Column(name = "url", nullable = false, columnDefinition = "TEXT")
    private String url;

    @Builder.Default
    @Column(name = "platform", nullable = false, length = 32)
    private String platform = "web";

    @Column(name = "title", length = 500)
    private String title;

    @Column(name = "thumbnail_url", columnDefinition = "TEXT")
    private String thumbnailUrl;

    @Column(name = "user_note", columnDefinition = "TEXT")
    private String userNote;

    @Builder.Default
    @Column(name = "topic_tag", nullable = false, length = 100)
    private String topicTag = "General";

    /**
     * True when the user explicitly picked or typed a category. Background enrichment
     * must never overwrite a locked category.
     */
    @Builder.Default
    @Column(name = "topic_locked", nullable = false)
    private Boolean topicLocked = false;

    @Builder.Default
    @Column(name = "est_duration_mins", nullable = false)
    private Integer estDurationMins = 5;

    @Builder.Default
    @Enumerated(EnumType.STRING)
    @Column(name = "status", nullable = false, length = 20)
    private LinkStatus status = LinkStatus.ACTIVE;

    @Column(name = "remind_at")
    private Instant remindAt;

    /**
     * The reminder strategy selected by the user: NONE, CUSTOM, TONIGHT, WEEKEND or DIGEST.
     * Nullable to stay compatible with rows created before this column existed.
     */
    @Column(name = "alert_preset", length = 20)
    private String alertPreset = "NONE";

    @Builder.Default
    @Column(name = "snooze_count", nullable = false)
    private Integer snoozeCount = 0;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @PrePersist
    void onCreate() {
        if (this.createdAt == null) {
            this.createdAt = Instant.now();
        }
        if (this.platform == null || this.platform.isBlank()) {
            this.platform = "web";
        }
        if (this.topicTag == null || this.topicTag.isBlank()) {
            this.topicTag = "General";
        }
        if (this.topicLocked == null) {
            this.topicLocked = false;
        }
        if (this.estDurationMins == null) {
            this.estDurationMins = 5;
        }
        if (this.alertPreset == null || this.alertPreset.isBlank()) {
            this.alertPreset = "NONE";
        }
        if (this.status == null) {
            this.status = LinkStatus.ACTIVE;
        }
        if (this.snoozeCount == null) {
            this.snoozeCount = 0;
        }
    }
}
