# Multi-stage build for LinkRet (Render / Koyeb / Oracle Cloud / any Docker host).
# One container serves BOTH the PWA frontend (/) and the JSON API (/api/**).

# Build stage: official Maven 3.9 + Temurin JDK 21 image avoids Alpine apk JDK mismatches.
FROM maven:3.9-eclipse-temurin-21-alpine AS build
WORKDIR /app

# Cache dependencies separately from source for faster rebuilds.
COPY pom.xml .
RUN mvn -B -q -DskipTests dependency:go-offline

# Build the executable Spring Boot jar (includes upgraded src/main/resources/static/).
COPY src ./src
RUN mvn -B -q clean package -DskipTests

# Runtime stage
FROM eclipse-temurin:21-jre-alpine
WORKDIR /app

# Create non-root user
RUN addgroup -S linkret && adduser -S linkret -G linkret
USER linkret

COPY --from=build --chown=linkret:linkret /app/target/*.jar /app/app.jar

# Render/Koyeb/Docker hosts provide PORT; Spring Boot reads it via server.port=${PORT:8080}.
# Tuned for 512 MB free-tier instances; override JAVA_TOOL_OPTIONS on larger plans if needed.
ENV PORT=8080 \
    JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=65 -XX:+UseSerialGC -XX:TieredStopAtLevel=1 -Xss512k"
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
    CMD wget -qO- "http://127.0.0.1:${PORT}/api/health" >/dev/null || exit 1

ENTRYPOINT ["java", "-jar", "/app/app.jar"]
