package com.linkret;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.linkret.model.Alert;
import com.linkret.model.AlertType;
import com.linkret.model.Link;
import com.linkret.repository.AlertRepository;
import com.linkret.repository.LinkRepository;
import com.linkret.repository.UserProfileRepository;
import com.linkret.scheduler.AlertScheduler;
import com.linkret.service.EnrichmentService;
import com.linkret.service.LinkEnrichmentWriter;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.nio.charset.StandardCharsets;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.temporal.ChronoUnit;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.forwardedUrl;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static org.hamcrest.Matchers.containsString;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class LinkRetApiTests {

    private static final ZoneId DEFAULT_ZONE = ZoneId.of("Asia/Kolkata");

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private LinkRepository linkRepository;

    @Autowired
    private AlertRepository alertRepository;

    @Autowired
    private UserProfileRepository userProfileRepository;

    @Autowired
    private LinkEnrichmentWriter enrichmentWriter;

    @Autowired
    private AlertScheduler alertScheduler;

    @MockitoBean
    private EnrichmentService enrichmentService;

    @BeforeEach
    void cleanDatabase() {
        alertRepository.deleteAll();
        linkRepository.deleteAll();
        userProfileRepository.deleteAll();
    }

    @Test
    void healthAndSinglePageAppLoad() throws Exception {
        mockMvc.perform(get("/api/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ok"))
                .andExpect(jsonPath("$.service").value("linkret"));

        mockMvc.perform(get("/"))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Security-Policy", containsString("script-src 'self'")))
                .andExpect(forwardedUrl("index.html"));

        mockMvc.perform(get("/index.html"))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Security-Policy", containsString("script-src 'self'")))
                .andExpect(content().string(containsString("Quick Capture")))
                .andExpect(content().string(containsString("Saved Library")));

        mockMvc.perform(get("/save")).andExpect(status().isNotFound());
        mockMvc.perform(get("/library")).andExpect(status().isNotFound());
    }

    @Test
    void createLinkReturns201WithDefaultsAndValidatesInput() throws Exception {
        JsonNode created = postLink(Map.of(
                "url", "https://example.com/guide",
                "userNote", "Read this later",
                "topicTag", "Study"
        ));
        assertThat(created.get("id").asText()).isNotBlank();
        assertThat(created.get("url").asText()).isEqualTo("https://example.com/guide");
        assertThat(created.get("userNote").asText()).isEqualTo("Read this later");
        assertThat(created.get("topicTag").asText()).isEqualTo("Study");
        assertThat(created.get("topicLocked").asBoolean()).isTrue();
        assertThat(created.get("status").asText()).isEqualTo("ACTIVE");
        assertThat(created.get("alertPreset").asText()).isEqualTo("NONE");
        assertThat(created.get("remindAt").isNull()).isTrue();
        assertThat(created.get("estDurationMins").asInt()).isEqualTo(5);

        JsonNode auto = postLink(Map.of("url", "https://example.org/post"));
        assertThat(auto.get("topicTag").asText()).isEqualTo("General");
        assertThat(auto.get("topicLocked").asBoolean()).isFalse();

        expectBadRequest(Map.of());
        expectBadRequest(Map.of("url", "ftp://example.com/file"));
        expectBadRequest(Map.of("url", "https://example.com/" + "a".repeat(2048)));
        expectBadRequest(Map.of("url", "https://example.com/ok", "userNote", "x".repeat(501)));
        expectBadRequest(Map.of("url", "https://example.com/ok", "topicTag", "x".repeat(101)));
        expectBadRequest(Map.of("url", "https://example.com/ok", "alertPreset", "LATER"));
        expectBadRequest(Map.of("url", "https://example.com/ok", "alertPreset", "CUSTOM"));
    }

    @Test
    void reminderPresetsAndCustomTimesAreResolved() throws Exception {
        Instant before = Instant.now();

        JsonNode tonight = postLink(Map.of("url", "https://example.com/tonight", "alertPreset", "TONIGHT"));
        assertThat(tonight.get("alertPreset").asText()).isEqualTo("TONIGHT");
        ZonedDateTime tonightAt = Instant.parse(tonight.get("remindAt").asText()).atZone(DEFAULT_ZONE);
        assertThat(tonightAt.toLocalTime()).isEqualTo(LocalTime.of(20, 0));
        assertThat(tonightAt.toInstant()).isAfterOrEqualTo(before.minusSeconds(1));

        JsonNode weekend = postLink(Map.of("url", "https://example.com/weekend", "alertPreset", "WEEKEND"));
        assertThat(weekend.get("alertPreset").asText()).isEqualTo("WEEKEND");
        ZonedDateTime weekendAt = Instant.parse(weekend.get("remindAt").asText()).atZone(DEFAULT_ZONE);
        assertThat(weekendAt.getDayOfWeek()).isEqualTo(DayOfWeek.SATURDAY);
        assertThat(weekendAt.toLocalTime()).isEqualTo(LocalTime.of(10, 0));
        assertThat(weekendAt.toInstant()).isAfter(before);

        JsonNode digest = postLink(Map.of("url", "https://example.com/digest", "alertPreset", "DIGEST"));
        assertThat(digest.get("alertPreset").asText()).isEqualTo("DIGEST");
        assertThat(digest.get("remindAt").isNull()).isTrue();

        Instant future = Instant.now().plus(2, ChronoUnit.HOURS).truncatedTo(ChronoUnit.SECONDS);
        JsonNode custom = postLink(Map.of(
                "url", "https://example.com/custom",
                "alertPreset", "CUSTOM",
                "remindAt", future.toString()
        ));
        assertThat(custom.get("alertPreset").asText()).isEqualTo("CUSTOM");
        assertThat(Instant.parse(custom.get("remindAt").asText())).isEqualTo(future);
    }

    @Test
    void enrichmentNeverOverwritesCustomCategory() throws Exception {
        JsonNode custom = postLink(Map.of(
                "url", "https://example.com/custom",
                "topicTag", "Study"
        ));
        UUID customId = UUID.fromString(custom.get("id").asText());

        enrichmentWriter.apply(customId, "Extracted Title", "https://images.example.com/thumb.jpg", "Video", 15);
        Link stored = linkRepository.findById(customId).orElseThrow();
        assertThat(stored.getTopicTag()).isEqualTo("Study");
        assertThat(stored.getTopicLocked()).isTrue();
        assertThat(stored.getTitle()).isEqualTo("Extracted Title");
        assertThat(stored.getThumbnailUrl()).isEqualTo("https://images.example.com/thumb.jpg");
        assertThat(stored.getEstDurationMins()).isEqualTo(15);

        mockMvc.perform(patch("/api/links/{id}", customId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("topicTag", "Work"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.topicTag").value("Work"));

        enrichmentWriter.apply(customId, "Another Title", null, "Article", 6);
        stored = linkRepository.findById(customId).orElseThrow();
        assertThat(stored.getTopicTag()).isEqualTo("Work");
        assertThat(stored.getTopicLocked()).isTrue();

        JsonNode auto = postLink(Map.of("url", "https://example.com/auto"));
        UUID autoId = UUID.fromString(auto.get("id").asText());

        enrichmentWriter.apply(autoId, "Auto Title", "https://img.example/a.jpg", "Coding", 9);
        stored = linkRepository.findById(autoId).orElseThrow();
        assertThat(stored.getTopicTag()).isEqualTo("Coding");
        assertThat(stored.getTopicLocked()).isFalse();

        enrichmentWriter.apply(autoId, "Replacement Title", "https://img.example/b.jpg", "Article", 3);
        stored = linkRepository.findById(autoId).orElseThrow();
        assertThat(stored.getTitle()).isEqualTo("Auto Title");
        assertThat(stored.getThumbnailUrl()).isEqualTo("https://img.example/a.jpg");
        assertThat(stored.getTopicTag()).isEqualTo("Coding");
        assertThat(stored.getEstDurationMins()).isEqualTo(3);
    }

    @Test
    void updateLinkEditsNoteCategoryAndReminder() throws Exception {
        JsonNode created = postLink(Map.of(
                "url", "https://example.com/edit",
                "userNote", "old note",
                "topicTag", "Reading",
                "alertPreset", "TONIGHT"
        ));
        UUID id = UUID.fromString(created.get("id").asText());
        Instant future = Instant.now().plus(30, ChronoUnit.MINUTES).truncatedTo(ChronoUnit.SECONDS);

        mockMvc.perform(patch("/api/links/{id}", id)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of(
                                "userNote", "new note",
                                "topicTag", "Work",
                                "alertPreset", "CUSTOM",
                                "remindAt", future.toString()
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.userNote").value("new note"))
                .andExpect(jsonPath("$.topicTag").value("Work"))
                .andExpect(jsonPath("$.alertPreset").value("CUSTOM"))
                .andExpect(jsonPath("$.remindAt").value(future.toString()));

        MvcResult cleared = mockMvc.perform(patch("/api/links/{id}", id)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"clearReminder\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.alertPreset").value("NONE"))
                .andReturn();
        JsonNode clearedJson = objectMapper.readTree(cleared.getResponse().getContentAsString(StandardCharsets.UTF_8));
        assertThat(clearedJson.get("remindAt").isNull()).isTrue();

        mockMvc.perform(patch("/api/links/{id}", id)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"topicTag\":\"\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.topicTag").value("General"));

        Link stored = linkRepository.findById(id).orElseThrow();
        assertThat(stored.getTopicLocked()).isFalse();
    }

    @Test
    void remindEndpointReschedulesAndMarksDue() throws Exception {
        JsonNode created = postLink(Map.of("url", "https://example.com/remind"));
        UUID id = UUID.fromString(created.get("id").asText());
        Instant future = Instant.now().plus(90, ChronoUnit.MINUTES).truncatedTo(ChronoUnit.SECONDS);

        mockMvc.perform(patch("/api/links/{id}/remind", id)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("remindAt", future.toString()))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.alertPreset").value("CUSTOM"))
                .andExpect(jsonPath("$.status").value("ACTIVE"))
                .andExpect(jsonPath("$.snoozeCount").value(1))
                .andExpect(jsonPath("$.remindAt").value(future.toString()));

        mockMvc.perform(patch("/api/links/{id}/remind", id)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isBadRequest());
        mockMvc.perform(patch("/api/links/{id}/remind", id)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"remindAt\":\"not-a-time\"}"))
                .andExpect(status().isBadRequest());
        mockMvc.perform(patch("/api/links/{id}/remind", UUID.randomUUID())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("remindAt", future.toString()))))
                .andExpect(status().isNotFound());

        mockMvc.perform(get("/api/links/due"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$").isEmpty());

        Instant past = Instant.now().minus(1, ChronoUnit.MINUTES).truncatedTo(ChronoUnit.SECONDS);
        mockMvc.perform(patch("/api/links/{id}/remind", id)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("remindAt", past.toString()))))
                .andExpect(status().isOk());

        mockMvc.perform(get("/api/links/due"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id").value(id.toString()));
    }

    @Test
    void librarySupportsSnoozeDoneRestoreAndDelete() throws Exception {
        JsonNode created = postLink(Map.of(
                "url", "https://example.com/lifecycle",
                "topicTag", "Reading"
        ));
        UUID id = UUID.fromString(created.get("id").asText());

        mockMvc.perform(patch("/api/links/{id}/snooze", id).param("days", "2"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.alertPreset").value("CUSTOM"))
                .andExpect(jsonPath("$.snoozeCount").value(1))
                .andExpect(jsonPath("$.status").value("ACTIVE"));

        Link snoozed = linkRepository.findById(id).orElseThrow();
        assertThat(snoozed.getRemindAt()).isBetween(
                Instant.now().plus(2, ChronoUnit.DAYS).minusSeconds(30),
                Instant.now().plus(2, ChronoUnit.DAYS).plusSeconds(30)
        );

        mockMvc.perform(get("/api/links/library"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.Reading[0].id").value(id.toString()));

        mockMvc.perform(patch("/api/links/{id}/done", id))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("DONE"));

        mockMvc.perform(get("/api/links/library"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.Reading").doesNotExist());
        mockMvc.perform(get("/api/links/library").param("status", "DONE"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.Reading[0].id").value(id.toString()));
        mockMvc.perform(get("/api/links").param("status", "DONE"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id").value(id.toString()));
        mockMvc.perform(get("/api/links"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$").isEmpty());

        mockMvc.perform(patch("/api/links/{id}/restore", id))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ACTIVE"));
        mockMvc.perform(get("/api/links/library"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.Reading[0].id").value(id.toString()));

        mockMvc.perform(delete("/api/links/{id}", id))
                .andExpect(status().isNoContent());
        mockMvc.perform(patch("/api/links/{id}/done", id))
                .andExpect(status().isNotFound());
    }

    @Test
    void profileSettingsUpdateAndValidate() throws Exception {
        mockMvc.perform(get("/api/profile"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.timezone").value("Asia/Kolkata"))
                .andExpect(jsonPath("$.digestDays").value("SUN"));

        MvcResult updated = mockMvc.perform(put("/api/profile")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of(
                                "timezone", "America/New_York",
                                "digestTime", "09:30",
                                "digestDays", "MON,WED,FRI"
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.timezone").value("America/New_York"))
                .andExpect(jsonPath("$.digestDays").value("MON,WED,FRI"))
                .andReturn();
        JsonNode profile = objectMapper.readTree(updated.getResponse().getContentAsString(StandardCharsets.UTF_8));
        assertThat(profile.get("digestTime").asText()).startsWith("09:30");

        mockMvc.perform(put("/api/profile")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("timezone", "Mars/Olympus"))))
                .andExpect(status().isBadRequest());
        mockMvc.perform(put("/api/profile")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("digestDays", "FUNDAY"))))
                .andExpect(status().isBadRequest());
        mockMvc.perform(put("/api/profile")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("digestDays", "daily"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.digestDays").value("DAILY"));
    }

    @Test
    void schedulerRecordsDueTimeBasedAlertOnceWhenPushIsUnconfigured() throws Exception {
        JsonNode created = postLink(Map.of(
                "url", "https://example.com/due",
                "alertPreset", "TONIGHT"
        ));
        UUID id = UUID.fromString(created.get("id").asText());
        Link link = linkRepository.findById(id).orElseThrow();
        UUID userId = link.getUserId();

        link.setRemindAt(Instant.now().minus(2, ChronoUnit.MINUTES));
        link.setAlertPreset("CUSTOM");
        linkRepository.save(link);

        alertScheduler.dispatchSmartAlerts();
        alertScheduler.dispatchSmartAlerts();

        List<Alert> alerts = alertRepository.findByUserIdAndAlertType(userId, AlertType.TIME_BASED);
        assertThat(alerts).hasSize(1);
        assertThat(alerts.get(0).getAlertType()).isEqualTo(AlertType.TIME_BASED);
        assertThat(alerts.get(0).getLinkIdsJson()).contains(id.toString());
    }

    private JsonNode postLink(Map<String, Object> body) throws Exception {
        MvcResult result = mockMvc.perform(post("/api/links")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(body)))
                .andExpect(status().isCreated())
                .andReturn();
        return objectMapper.readTree(result.getResponse().getContentAsString(StandardCharsets.UTF_8));
    }

    private void expectBadRequest(Map<String, Object> body) throws Exception {
        mockMvc.perform(post("/api/links")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(body)))
                .andExpect(status().isBadRequest());
    }

    private String json(Map<String, Object> body) throws Exception {
        return objectMapper.writeValueAsString(new LinkedHashMap<>(body));
    }
}
