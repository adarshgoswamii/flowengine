package dev.flow;

import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.web.servlet.MockMvc;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = "spring.datasource.url=${TEST_DB_URL:jdbc:h2:mem:runs;MODE=PostgreSQL}")
@AutoConfigureMockMvc
class RunApiTest {
    @Autowired MockMvc api;

    private String create() throws Exception {
        return api.perform(post("/runs").contentType("application/json").content("""
            {"tasks":[{"id":1,"name":"Test"},{"id":2,"name":"Build"},{"id":3,"name":"Ship"}],
             "dependencies":[{"before":1,"after":3},{"before":2,"after":3}]}
            """)).andExpect(status().isCreated())
                .andExpect(jsonPath("$.tasks[0].state").value("READY"))
                .andExpect(jsonPath("$.tasks[2].state").value("BLOCKED"))
                .andReturn().getResponse().getHeader("Location");
    }

    @Test
    void completionRequiresEveryPrerequisiteAndIsIdempotent() throws Exception {
        String run = create();
        String other = create();
        String path = run + "/tasks/{id}/completion";
        api.perform(put(path, 1)).andExpect(status().isOk());
        api.perform(put(path, 1)).andExpect(status().isOk());
        api.perform(put(path, 3)).andExpect(status().isConflict());
        api.perform(put(path, 2)).andExpect(jsonPath("$.tasks[2].state").value("READY"));
        api.perform(put(path, 3)).andExpect(status().isOk());
        api.perform(get(run)).andExpect(jsonPath("$.tasks[2].state").value("DONE"));
        api.perform(get(other)).andExpect(jsonPath("$.tasks[0].state").value("READY"));
    }

    @Test
    void missingRunAndTaskReturn404() throws Exception {
        api.perform(get("/runs/" + UUID.randomUUID())).andExpect(status().isNotFound());
        api.perform(put(create() + "/tasks/99/completion")).andExpect(status().isNotFound());
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "[]",
        "[null]",
        "[{\"id\":1.5,\"name\":\"A\"}]",
        "[{\"id\":1,\"name\":\"   \"}]",
        "[{\"id\":1,\"name\":\"A\"},{\"id\":2,\"name\":\" a \"}]",
        "[{\"id\":1,\"name\":\"A\"},{\"id\":1,\"name\":\"B\"}]"
    })
    void rejectsInvalidTasks(String tasks) throws Exception {
        api.perform(post("/runs").contentType("application/json").content(
                "{\"tasks\":" + tasks + ",\"dependencies\":[]}")).andExpect(status().isBadRequest());
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "[{\"before\":1,\"after\":2},{\"before\":2,\"after\":1}]",
        "[{\"before\":1,\"after\":2},{\"before\":1,\"after\":2}]",
        "[{\"before\":1,\"after\":3}]",
        "[{\"before\":1,\"after\":1}]"
    })
    void rejectsInvalidEdges(String edges) throws Exception {
        api.perform(post("/runs").contentType("application/json").content("""
                {"tasks":[{"id":1,"name":"A"},{"id":2,"name":"B"}],"dependencies":%s}
                """.formatted(edges))).andExpect(status().isBadRequest());
    }
}
