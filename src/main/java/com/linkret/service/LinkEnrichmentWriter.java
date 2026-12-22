package com.linkret.service;

import com.linkret.model.Link;
import com.linkret.repository.LinkRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.UUID;

/**
 * Writes enrichment results in a short, isolated transaction.
 * Only enrichment-owned columns are touched, so user actions (done, snooze, delete, edit)
 * performed while scraping/classification is in flight are never overwritten.
 */
@Service
@RequiredArgsConstructor
public class LinkEnrichmentWriter {

    private final LinkRepository linkRepository;

    @Transactional
    public void apply(UUID linkId,
                      String title,
                      String thumbnailUrl,
                      String topicTag,
                      Integer estDurationMins) {
        if (linkId == null) {
            return;
        }
        Link link = linkRepository.findById(linkId).orElse(null);
        if (link == null) {
            return;
        }

        if (title != null && !title.isBlank() && isBlank(link.getTitle())) {
            link.setTitle(title.trim());
        }
        if (thumbnailUrl != null && !thumbnailUrl.isBlank() && isBlank(link.getThumbnailUrl())) {
            link.setThumbnailUrl(thumbnailUrl.trim());
        }

        // A user-picked category (locked, or a legacy non-General value) is never overwritten.
        boolean userChoseTopic = Boolean.TRUE.equals(link.getTopicLocked())
                || (!isBlank(link.getTopicTag())
                    && !link.getTopicTag().trim().equalsIgnoreCase("General"));
        if (!userChoseTopic && topicTag != null && !topicTag.isBlank()) {
            link.setTopicTag(topicTag.trim());
        }
        if (estDurationMins != null && estDurationMins >= 0) {
            link.setEstDurationMins(estDurationMins);
        }
        if (isBlank(link.getTopicTag())) {
            link.setTopicTag("General");
        }
    }

    private boolean isBlank(String value) {
        return value == null || value.isBlank();
    }
}
