package com.linkret.controller;

import com.linkret.controller.dto.CreateLinkRequest;
import com.linkret.controller.dto.UpdateLinkRequest;
import com.linkret.model.Link;
import com.linkret.service.LinkService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api/links")
@RequiredArgsConstructor
public class LinkController {

    private final LinkService linkService;

    @PostMapping
    public ResponseEntity<Link> createLink(@RequestBody CreateLinkRequest request) {
        Link created = linkService.createLink(request);
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }

    @GetMapping("/due")
    public List<Link> getDueLinks() {
        return linkService.getDueLinks();
    }

    @GetMapping("/mood")
    public List<Link> getMoodLinks(@RequestParam(name = "maxMins", defaultValue = "10") int maxMins) {
        return linkService.getMoodLinks(maxMins);
    }

    @GetMapping
    public List<Link> getLinks(@RequestParam(name = "status", defaultValue = "ACTIVE") String status) {
        return linkService.getLinksByStatus(status);
    }

    @GetMapping("/library")
    public Map<String, List<Link>> getLibrary(@RequestParam(name = "status", defaultValue = "ACTIVE") String status) {
        return linkService.getLibraryGroupedByTopic(linkService.parseStatus(status));
    }

    @PatchMapping("/{id}/snooze")
    public Link snoozeLink(@PathVariable UUID id, @RequestParam(name = "days", defaultValue = "2") int days) {
        return linkService.snoozeLink(id, days);
    }

    @PatchMapping("/{id}/done")
    public Link markDone(@PathVariable UUID id) {
        return linkService.markDone(id);
    }

    @PatchMapping("/{id}/restore")
    public Link restoreLink(@PathVariable UUID id) {
        return linkService.restoreLink(id);
    }

    @PatchMapping("/{id}")
    public Link updateLink(@PathVariable UUID id, @RequestBody UpdateLinkRequest request) {
        return linkService.updateLink(id, request);
    }

    /**
     * Reschedules the reminder to an arbitrary future instant.
     * Used by the front-end "Snooze 5m" button in the in-app notification card.
     * Body: { "remindAt": "<ISO-8601 instant>" }
     */
    @PatchMapping("/{id}/remind")
    public Link rescheduleReminder(@PathVariable UUID id, @RequestBody Map<String, String> body) {
        String remindAtStr = body == null ? null : body.get("remindAt");
        if (remindAtStr == null || remindAtStr.isBlank()) {
            throw new IllegalArgumentException("remindAt is required in the request body");
        }
        Instant newRemindAt;
        try {
            newRemindAt = Instant.parse(remindAtStr);
        } catch (Exception ex) {
            throw new IllegalArgumentException("remindAt must be a valid ISO-8601 instant, e.g. 2026-12-20T15:30:00Z");
        }
        return linkService.rescheduleReminder(id, newRemindAt);
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> deleteLink(@PathVariable UUID id) {
        linkService.deleteLink(id);
        return ResponseEntity.noContent().build();
    }
}
