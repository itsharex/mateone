# syntax=docker/dockerfile:1
ARG BUILDER_IMAGE=maven:3.9-eclipse-temurin-21
FROM ${BUILDER_IMAGE} AS builder
WORKDIR /build/java
COPY java/pom.xml ./pom.xml
COPY java/mateone-domain/pom.xml ./mateone-domain/pom.xml
COPY java/mateone-application/pom.xml ./mateone-application/pom.xml
COPY java/mateone-infrastructure/pom.xml ./mateone-infrastructure/pom.xml
COPY java/mateone-interfaces/pom.xml ./mateone-interfaces/pom.xml
COPY java ./
RUN --mount=type=cache,target=/root/.m2 mvn -B -DskipTests package

FROM eclipse-temurin:21-jre-alpine AS runtime
WORKDIR /app
RUN addgroup -S mateone && adduser -S mateone -G mateone
COPY --from=builder /build/java/mateone-interfaces/target/mateone-interfaces-*.jar /app/mateone-control-plane.jar
RUN chown -R mateone:mateone /app
USER mateone
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=6 \
  CMD wget -qO- http://127.0.0.1:8080/api/v1/health | grep -q mateone-control-plane || exit 1
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=75.0", "-jar", "/app/mateone-control-plane.jar"]
