package vip.mate.mateone.interfaces.rest;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.env.Environment;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import vip.mate.mateone.application.port.WorkspaceFilePort;
import vip.mate.mateone.domain.shared.DomainException;
import vip.mate.mateone.domain.shared.ErrorCode;
import vip.mate.mateone.infrastructure.config.MateOneProperties;
import vip.mate.mateone.interfaces.web.ApiResponse;
import vip.mate.mateone.interfaces.web.AuthContext;

import java.util.List;

@RestController
@RequestMapping("/api/v1/workspace")
public class WorkspaceController {

    public record TreeRequest(String root, Integer maxDepth, Integer maxEntries) {
    }

    public record ReadRequest(String root, String path, Integer maxBytes) {
    }

    public record FuzzyRequest(String root, String query, Integer limit) {
    }

    public record GitContextRequest(String repoDir) {
    }

    public record GitDiffRequest(String repoDir, Boolean staged) {
    }

    public record ExecRequest(String root, String command, Integer timeoutSecs) {
    }

    private final WorkspaceFilePort workspaceFiles;
    private final MateOneProperties properties;
    private final Environment environment;

    public WorkspaceController(WorkspaceFilePort workspaceFiles) {
        this(workspaceFiles, new MateOneProperties(), null);
    }

    @Autowired
    public WorkspaceController(
            WorkspaceFilePort workspaceFiles,
            MateOneProperties properties,
            Environment environment
    ) {
        this.workspaceFiles = workspaceFiles;
        this.properties = properties != null ? properties : new MateOneProperties();
        this.environment = environment;
    }

    private void guardLocalWorkspaceAccess() {
        String[] activeProfiles = environment != null ? environment.getActiveProfiles() : new String[0];
        if (properties.isBackendMode() && !properties.isLocalWorkspaceFallbackAllowed(activeProfiles)) {
            throw new DomainException(
                    ErrorCode.FORBIDDEN,
                    "error.workspace.remote_host_exec_disabled",
                    "Server-side local workspace access is disabled in backend deployment mode"
            );
        }
    }

    @PostMapping("/files/tree")
    public ApiResponse<List<WorkspaceFilePort.FileEntry>> listTree(@RequestBody TreeRequest req) {
        AuthContext.requireAccountId();
        guardLocalWorkspaceAccess();
        int depth = req.maxDepth() != null ? req.maxDepth() : 5;
        int entries = req.maxEntries() != null ? req.maxEntries() : 300;
        return ApiResponse.ok(workspaceFiles.listTree(req.root(), depth, entries));
    }

    @PostMapping("/files/read")
    public ApiResponse<WorkspaceFilePort.FileReadResult> readFile(@RequestBody ReadRequest req) {
        AuthContext.requireAccountId();
        guardLocalWorkspaceAccess();
        return ApiResponse.ok(workspaceFiles.readFile(req.root(), req.path(), req.maxBytes()));
    }

    @PostMapping("/files/fuzzy")
    public ApiResponse<List<WorkspaceFilePort.FuzzyMatch>> fuzzyFind(@RequestBody FuzzyRequest req) {
        AuthContext.requireAccountId();
        guardLocalWorkspaceAccess();
        int limit = req.limit() != null ? req.limit() : 30;
        return ApiResponse.ok(workspaceFiles.fuzzyFind(req.root(), req.query(), limit));
    }

    @PostMapping("/git/context")
    public ApiResponse<WorkspaceFilePort.GitContextInfo> gitContext(@RequestBody GitContextRequest req) {
        AuthContext.requireAccountId();
        guardLocalWorkspaceAccess();
        return ApiResponse.ok(workspaceFiles.gitContext(req.repoDir()));
    }

    @PostMapping("/git/diff")
    public ApiResponse<WorkspaceFilePort.GitDiffResult> gitDiff(@RequestBody GitDiffRequest req) {
        AuthContext.requireAccountId();
        guardLocalWorkspaceAccess();
        return ApiResponse.ok(workspaceFiles.gitDiff(req.repoDir(), Boolean.TRUE.equals(req.staged())));
    }

    @PostMapping("/exec")
    public ApiResponse<WorkspaceFilePort.ShellExecResult> execCommand(@RequestBody ExecRequest req) {
        AuthContext.requireAccountId();
        guardLocalWorkspaceAccess();
        return ApiResponse.ok(workspaceFiles.execCommand(req.root(), req.command(), req.timeoutSecs()));
    }
}
