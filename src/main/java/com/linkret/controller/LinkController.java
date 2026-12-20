package com.linkret.controller;

import com.linkret.controller.dto.CreateLinkRequest;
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

    @GetMapping("/library")
    public Map<String, List<Link>> getLibrary() {
        return linkService.getLibraryGroupedByTopic();
    }

    @PatchMapping("/{id}/snooze")
    public Link snoozeLink(@PathVariable UUID id, @RequestParam(name = "days", defaultValue = "2") int days) {
        return linkService.snoozeLink(id, days);
    }

    @PatchMapping("/{id}/done")
    public Link markDone(@PathVariable UUID id) {
        return linkService.markDone(id);
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> deleteLink(@PathVariable UUID id) {
        linkService.deleteLink(id);
        return ResponseEntity.noContent().build();
    }
}
