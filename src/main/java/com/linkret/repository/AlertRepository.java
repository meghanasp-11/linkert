package com.linkret.repository;

import com.linkret.model.Alert;
import com.linkret.model.AlertType;
import org.springframework.data.jpa.repository.JpaRepository;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

public interface AlertRepository extends JpaRepository<Alert, UUID> {

    List<Alert> findBySentAtIsNullAndScheduledForLessThanEqual(Instant now);

    List<Alert> findByUserIdAndAlertTypeOrderByScheduledForDesc(UUID userId, AlertType alertType);

    List<Alert> findByUserIdAndAlertType(UUID userId, AlertType alertType);

    boolean existsByUserIdAndAlertTypeAndScheduledFor(UUID userId, AlertType alertType, Instant scheduledFor);
}
