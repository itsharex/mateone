package vip.mate.mateone.interfaces.rest;

import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import vip.mate.mateone.application.harness.HarnessCapabilityApplicationService;
import vip.mate.mateone.application.tenant.EnterpriseTenantAccessGuard;
import vip.mate.mateone.domain.harness.DeviceControlCommand;
import vip.mate.mateone.domain.identity.WorkspaceRole;
import vip.mate.mateone.domain.shared.DomainException;
import vip.mate.mateone.interfaces.web.ApiResponse;
import vip.mate.mateone.interfaces.web.AuthContext;

import java.util.List;

@RestController
@RequestMapping("/api/v1/harness")
public class HarnessCapabilityController {

    private final HarnessCapabilityApplicationService harnessService;
    private final EnterpriseTenantAccessGuard accessGuard;

    public HarnessCapabilityController(
            HarnessCapabilityApplicationService harnessService,
            EnterpriseTenantAccessGuard accessGuard
    ) {
        this.harnessService = harnessService;
        this.accessGuard = accessGuard;
    }

    private String authorize(String headerTenantId, String paramTenantId, WorkspaceRole.Permission permission) {
        AuthContext.Principal principal = AuthContext.require();
        String effectiveHeader = (principal.apiKeyTenantId() != null && !principal.apiKeyTenantId().isBlank())
                ? principal.apiKeyTenantId()
                : headerTenantId;
        String tenantId = EnterpriseTenantAccessGuard.normalizeTenantId(effectiveHeader, paramTenantId);
        accessGuard.requirePermission(principal.accountId(), principal.role(), tenantId, permission);
        return tenantId;
    }

    private boolean isTenantManagerOrAdmin(AuthContext.Principal principal, String tenantId) {
        if (principal.isAdmin()) {
            return true;
        }
        try {
            accessGuard.requirePermission(
                    principal.accountId(), principal.role(), tenantId, WorkspaceRole.Permission.MEMBER_MANAGE
            );
            return true;
        } catch (DomainException ex) {
            return false;
        }
    }

    @GetMapping("/capabilities")
    public ResponseEntity<ApiResponse<HarnessCapabilityApplicationService.EffectiveHarnessCapabilityBundle>> getCapabilities(
            @RequestHeader(value = "X-Tenant-Id", required = false) String headerTenantId,
            @RequestParam(value = "tenantId", required = false) String paramTenantId,
            @RequestParam(value = "harness", required = false) String harness,
            @RequestHeader(value = HttpHeaders.IF_NONE_MATCH, required = false) String ifNoneMatch
    ) {
        String tenantId = authorize(headerTenantId, paramTenantId, WorkspaceRole.Permission.READ_ONLY);
        var bundle = harnessService.resolveEffectiveBundle(AuthContext.requireAccountId(), tenantId, harness);
        if (ifNoneMatch != null && ifNoneMatch.trim().equals(bundle.etag())) {
            return ResponseEntity.status(HttpStatus.NOT_MODIFIED).eTag(bundle.etag()).build();
        }
        return ResponseEntity.ok().eTag(bundle.etag()).body(ApiResponse.ok(bundle));
    }

    @GetMapping("/bundles")
    public ApiResponse<List<HarnessCapabilityApplicationService.HarnessBundleView>> listBundles(
            @RequestHeader(value = "X-Tenant-Id", required = false) String headerTenantId,
            @RequestParam(value = "tenantId", required = false) String paramTenantId
    ) {
        String tenantId = authorize(headerTenantId, paramTenantId, WorkspaceRole.Permission.READ_ONLY);
        return ApiResponse.ok(harnessService.listBundles(tenantId));
    }

    @PutMapping("/bundles")
    public ApiResponse<HarnessCapabilityApplicationService.HarnessBundleView> upsertBundle(
            @RequestHeader(value = "X-Tenant-Id", required = false) String headerTenantId,
            @RequestParam(value = "tenantId", required = false) String paramTenantId,
            @RequestBody HarnessCapabilityApplicationService.UpsertHarnessBundleCommand cmd
    ) {
        String tenantId = authorize(headerTenantId, paramTenantId, WorkspaceRole.Permission.MEMBER_MANAGE);
        return ApiResponse.ok(harnessService.upsertBundle(tenantId, AuthContext.requireAccountId(), cmd));
    }

    @DeleteMapping("/bundles/{id}")
    public ApiResponse<Void> deleteBundle(
            @RequestHeader(value = "X-Tenant-Id", required = false) String headerTenantId,
            @RequestParam(value = "tenantId", required = false) String paramTenantId,
            @PathVariable("id") String id
    ) {
        String tenantId = authorize(headerTenantId, paramTenantId, WorkspaceRole.Permission.MEMBER_MANAGE);
        harnessService.deleteBundle(tenantId, AuthContext.requireAccountId(), id);
        return ApiResponse.ok(null);
    }

    @GetMapping("/fleet/compliance")
    public ApiResponse<HarnessCapabilityApplicationService.FleetComplianceSummary> fleetCompliance(
            @RequestHeader(value = "X-Tenant-Id", required = false) String headerTenantId,
            @RequestParam(value = "tenantId", required = false) String paramTenantId
    ) {
        String tenantId = authorize(headerTenantId, paramTenantId, WorkspaceRole.Permission.READ_ONLY);
        return ApiResponse.ok(harnessService.getFleetCompliance(tenantId));
    }

    @PostMapping("/devices/{deviceId}/sync-ack")
    public ApiResponse<HarnessCapabilityApplicationService.DeviceSyncStateView> syncAck(
            @RequestHeader(value = "X-Tenant-Id", required = false) String headerTenantId,
            @RequestParam(value = "tenantId", required = false) String paramTenantId,
            @PathVariable("deviceId") String deviceId,
            @RequestBody HarnessCapabilityApplicationService.DeviceSyncAckCommand cmd
    ) {
        String tenantId = authorize(headerTenantId, paramTenantId, WorkspaceRole.Permission.READ_ONLY);
        return ApiResponse.ok(harnessService.reportDeviceSyncAck(
                AuthContext.requireAccountId(), tenantId, deviceId, cmd
        ));
    }

    @PostMapping("/devices/{deviceId}/commands")
    public ApiResponse<DeviceControlCommand> dispatchCommand(
            @RequestHeader(value = "X-Tenant-Id", required = false) String headerTenantId,
            @RequestParam(value = "tenantId", required = false) String paramTenantId,
            @PathVariable("deviceId") String deviceId,
            @RequestBody HarnessCapabilityApplicationService.DispatchDeviceCommand cmd
    ) {
        AuthContext.Principal principal = AuthContext.require();
        String tenantId = authorize(headerTenantId, paramTenantId, WorkspaceRole.Permission.SESSION_RUN);
        boolean isManager = isTenantManagerOrAdmin(principal, tenantId);
        return ApiResponse.ok(harnessService.dispatchDeviceCommand(
                tenantId, principal.accountId(), isManager, deviceId, cmd
        ));
    }

    @GetMapping("/devices/{deviceId}/commands/pending")
    public ApiResponse<List<DeviceControlCommand>> pendingCommands(@PathVariable("deviceId") String deviceId) {
        return ApiResponse.ok(harnessService.listPendingCommands(AuthContext.requireAccountId(), deviceId));
    }

    @PostMapping("/devices/{deviceId}/commands/{commandId}/ack")
    public ApiResponse<DeviceControlCommand> ackCommand(
            @PathVariable("deviceId") String deviceId,
            @PathVariable("commandId") String commandId,
            @RequestBody(required = false) HarnessCapabilityApplicationService.AckDeviceCommand cmd
    ) {
        return ApiResponse.ok(harnessService.ackDeviceCommand(
                AuthContext.requireAccountId(), deviceId, commandId, cmd
        ));
    }
}
