# Multi-stage build for LinkRet (free-tier friendly: Render / Koyeb)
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

# Render/Koyeb provide PORT; Spring Boot reads 
ENV PORT=8080
EXPOSE 8080

ENTRYPOINT ["java","-jar","/app/app.jar"]
