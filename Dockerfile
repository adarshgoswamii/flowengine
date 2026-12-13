FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /workspace
COPY pom.xml index.html app.mjs graph.mjs styles.css ./
COPY src src
RUN mvn --batch-mode --no-transfer-progress package

FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=build /workspace/target/flowengine-*.jar /app/flowengine.jar
ENV SERVER_ADDRESS=0.0.0.0 JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=60 -XX:ActiveProcessorCount=2"
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["java","-jar","/app/flowengine.jar"]
