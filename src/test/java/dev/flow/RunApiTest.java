package dev.flow;

import java.util.UUID;
import org.springframework.security.test.context.support.WithMockUser;
import org.springframework.security.test.context.support.WithAnonymousUser;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.web.servlet.MockMvc;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@WithMockUser
@SpringBootTest(properties = {"FLOW_PASSWORD=test-only-credential", "spring.datasource.url=${TEST_DB_URL:jdbc:h2:mem:runs;MODE=PostgreSQL}"})
@AutoConfigureMockMvc
class RunApiTest {
    @Autowired MockMvc api;

    @Test
    @WithAnonymousUser
    void protectsRunsAndSession() throws Exception {
        api.perform(get("/runs")).andExpect(status().isUnauthorized());
        api.perform(get("/session")).andExpect(status().isUnauthorized());
        api.perform(get("/health")).andExpect(status().isOk());
    }

    @Test
    void rejectsWritesWithoutToken() throws Exception {
        api.perform(post("/runs")).andExpect(status().isForbidden());
        api.perform(put("/runs/" + UUID.randomUUID() + "/tasks/1/completion"))
                .andExpect(status().isForbidden());
    }

    @Test
    void listsRecentRuns() throws Exception {
        String id = create().substring("/runs/".length());
        api.perform(get("/runs")).andExpect(jsonPath("$[0]").value(id));
    }

    private String create() throws Exception {
        return api.perform(post("/runs").with(csrf()).contentType("application/json").content("""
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
        api.perform(put(path, 1).with(csrf())).andExpect(status().isOk());
        api.perform(put(path, 1).with(csrf())).andExpect(status().isOk());
        api.perform(put(path, 3).with(csrf())).andExpect(status().isConflict());
        api.perform(put(path, 2).with(csrf())).andExpect(jsonPath("$.tasks[2].state").value("READY"));
        api.perform(put(path, 3).with(csrf())).andExpect(status().isOk());
        api.perform(get(run)).andExpect(jsonPath("$.tasks[2].state").value("DONE"));
        api.perform(get(other)).andExpect(jsonPath("$.tasks[0].state").value("READY"));
    }

    @Test
    void missingRunAndTaskReturn404() throws Exception {
        api.perform(get("/runs/" + UUID.randomUUID())).andExpect(status().isNotFound());
        api.perform(put(create() + "/tasks/99/completion").with(csrf())).andExpect(status().isNotFound());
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
        api.perform(post("/runs").with(csrf()).contentType("application/json").content(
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
        api.perform(post("/runs").with(csrf()).contentType("application/json").content("""
                {"tasks":[{"id":1,"name":"A"},{"id":2,"name":"B"}],"dependencies":%s}
                """.formatted(edges))).andExpect(status().isBadRequest());
    }
}
