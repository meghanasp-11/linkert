# Multi-stage build for LinkRet (Render free Docker web service / any Docker host).
# One container serves BOTH the PWA frontend (/) and the JSON API (/api/**).
# Build stage
FROM eclipse-temurin:21-jdk-alpine AS build
WORKDIR /app

# Install Maven
RUN apk add --no-cache maven

# Cache dependencies
COPY pom.xml .
RUN mvn -q -DskipTests dependency:go-offline

# Build application
COPY src ./src
RUN mvn -q clean package -DskipTests

# Runtime stage
FROM eclipse-temurin:21-jre-alpine
WORKDIR /app

# Create non-root user
RUN addgroup -S linkret && adduser -S linkret -G linkret
USER linkret

COPY --from=build /app/target/*.jar /app/app.jar

# Render/Docker hosts provide PORT; Spring Boot reads it via server.port=${PORT:8080}.
# Cap heap for 512 MB free instances; override JAVA_TOOL_OPTIONS on bigger plans if needed.
ENV PORT=8080 \
    JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=70 -XX:+UseSerialGC"
EXPOSE 8080

ENTRYPOINT ["java", "-jar", "/app/app.jar"]
