package dev.flow;

import java.util.List;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import static org.junit.jupiter.api.Assertions.*;

class WorkflowTest {
    @Test
    void rejectsNamesThatAreBlankInThePlanner() {
        assertBadRequest("\u00a0\u202f\ufeff");
    }

    @Test
    void rejectsDuplicatesAfterTrimmingAndCaseFolding() {
        var workflow = new Workflow(List.of(new Workflow.Task(1, "Build"),
                new Workflow.Task(2, "\u00a0build\u202f")), List.of());
        assertThrows(ResponseStatusException.class, workflow::validate);
    }

    @Test
    void trimsOnlyBoundariesBeforeCheckingLength() {
        String name = "A\u00a0" + "b".repeat(58);
        var task = new Workflow.Task(1, " \ufeff" + name + "\u00a0 ");
        new Workflow(List.of(task), List.of()).validate();
        assertEquals(name, task.name());
    }

    @Test
    void stillRejectsControlsAndMissingNames() {
        assertBadRequest("\tBuild");
        assertBadRequest(null);
    }

    @Test
    void rejectsUnpairedSurrogatesButAcceptsSupplementaryCharacters() {
        assertBadRequest("Build\ud800");
        assertBadRequest("\udc00Deploy");
        new Workflow(List.of(new Workflow.Task(1, "Launch 🚀")), List.of()).validate();
    }

    private void assertBadRequest(String name) {
        var workflow = new Workflow(List.of(new Workflow.Task(1, name)), List.of());
        var error = assertThrows(ResponseStatusException.class, workflow::validate);
        assertEquals(HttpStatus.BAD_REQUEST, error.getStatusCode());
    }
}
