package com.linkret.repository;

import com.linkret.model.Link;
import com.linkret.model.LinkStatus;
import org.springframework.data.jpa.repository.JpaRepository;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

public interface LinkRepository extends JpaRepository<Link, UUID> {

    List<Link> findByStatusAndRemindAtLessThanEqualOrderByRemindAtAsc(LinkStatus status, Instant now);

    List<Link> findByStatusAndEstDurationMinsLessThanEqualOrderByCreatedAtDesc(LinkStatus status, Integer maxMins);

    List<Link> findByStatusOrderByCreatedAtDesc(LinkStatus status);

    List<Link> findByStatusNotOrderByCreatedAtDesc(LinkStatus status);

    List<Link> findByUserIdAndStatus(UUID userId, LinkStatus status);

    List<Link> findByUserIdAndStatusAndRemindAtIsNullOrderByCreatedAtDesc(UUID userId, LinkStatus status);
}
