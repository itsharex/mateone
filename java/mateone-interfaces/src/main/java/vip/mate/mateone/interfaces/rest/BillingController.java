package vip.mate.mateone.interfaces.rest;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import vip.mate.mateone.application.modelaccess.SaasBillingApplicationService;
import vip.mate.mateone.application.port.CloudLlmProxyPort;
import vip.mate.mateone.domain.modelaccess.AccountWallet;
import vip.mate.mateone.domain.modelaccess.CreditLedgerEntry;
import vip.mate.mateone.domain.modelaccess.ModelDistributionPolicy;
import vip.mate.mateone.domain.shared.DomainException;
import vip.mate.mateone.domain.shared.ErrorCode;
import vip.mate.mateone.infrastructure.config.MateOneProperties;
import vip.mate.mateone.interfaces.web.ApiResponse;
import vip.mate.mateone.interfaces.web.AuthContext;

import java.util.List;

@RestController
@RequestMapping("/api/v1/billing")
public class BillingController {

    public record RechargeRequest(
            long amountUsdMicros,
            String planTier,
            String note,
            String targetAccountId
    ) {
    }

    private final SaasBillingApplicationService billingService;
    private final MateOneProperties properties;

    public BillingController(SaasBillingApplicationService billingService) {
        this(billingService, new MateOneProperties());
    }

    @Autowired
    public BillingController(SaasBillingApplicationService billingService, MateOneProperties properties) {
        this.billingService = billingService;
        this.properties = properties != null ? properties : new MateOneProperties();
    }

    @GetMapping("/wallet")
    public ApiResponse<AccountWallet> getWallet() {
        return ApiResponse.ok(billingService.getOrCreateWallet(AuthContext.requireAccountId()));
    }

    @PostMapping("/recharge")
    public ApiResponse<AccountWallet> recharge(@RequestBody RechargeRequest req) {
        AuthContext.Principal principal = AuthContext.require();
        String requestedTarget = (req != null && req.targetAccountId() != null && !req.targetAccountId().isBlank())
                ? req.targetAccountId().trim()
                : null;
        String effectiveTargetAccountId;
        if (principal.isAdmin()) {
            effectiveTargetAccountId = requestedTarget != null ? requestedTarget : principal.accountId();
        } else if (properties.isDemoSelfRechargeAllowed() && principal.localSkip()) {
            if (requestedTarget != null && !requestedTarget.equals(principal.accountId())) {
                throw new DomainException(
                        ErrorCode.FORBIDDEN,
                        "error.billing.admin_required",
                        "Platform administrator privileges are required to recharge another account"
                );
            }
            effectiveTargetAccountId = principal.accountId();
        } else {
            throw new DomainException(
                    ErrorCode.FORBIDDEN,
                    "error.billing.self_recharge_disabled",
                    "Self-service credit recharge is disabled on this server"
            );
        }
        return ApiResponse.ok(billingService.rechargeCredits(
                effectiveTargetAccountId,
                req != null ? req.amountUsdMicros() : 0L,
                req != null ? req.planTier() : null,
                req != null ? req.note() : null
        ));
    }

    @GetMapping("/ledger")
    public ApiResponse<List<CreditLedgerEntry>> listLedger(
            @RequestParam(value = "limit", defaultValue = "30") int limit
    ) {
        return ApiResponse.ok(billingService.listLedger(AuthContext.requireAccountId(), limit));
    }

    @GetMapping("/managed-models")
    public ApiResponse<List<SaasBillingApplicationService.ManagedCloudModelView>> listManagedModels(
            @RequestParam(value = "includeDisabled", defaultValue = "false") boolean includeDisabled,
            @RequestParam(value = "onlyConfigured", defaultValue = "false") boolean onlyConfigured,
            @RequestParam(value = "tenantId", required = false) String tenantId
    ) {
        AuthContext.Principal principal = AuthContext.require();
        String effectiveTenantId = (tenantId != null && !tenantId.isBlank())
                ? tenantId.trim()
                : (principal.apiKeyTenantId() != null && !principal.apiKeyTenantId().isBlank()
                ? principal.apiKeyTenantId()
                : "*");
        return ApiResponse.ok(billingService.listManagedModelsForAccount(
                principal.accountId(),
                effectiveTenantId,
                includeDisabled,
                onlyConfigured
        ));
    }

    @PostMapping("/managed-models")
    public ApiResponse<SaasBillingApplicationService.ManagedCloudModelView> upsertManagedModel(
            @RequestBody SaasBillingApplicationService.UpsertManagedModelCommand cmd
    ) {
        requirePlatformAdminOrLocalDev(AuthContext.require());
        return ApiResponse.ok(billingService.upsertManagedModel(cmd));
    }

    @DeleteMapping("/managed-models/{id}")
    public ApiResponse<Void> deleteManagedModel(@PathVariable("id") String id) {
        requirePlatformAdminOrLocalDev(AuthContext.require());
        billingService.deleteManagedModel(id);
        return ApiResponse.ok(null);
    }

    @PostMapping("/managed-models/discover")
    public ApiResponse<CloudLlmProxyPort.DiscoverModelsResult> discoverManagedModels(
            @RequestBody SaasBillingApplicationService.DiscoverModelsCommand cmd
    ) {
        requirePlatformAdminOrLocalDev(AuthContext.require());
        return ApiResponse.ok(billingService.discoverUpstreamModels(cmd));
    }

    @PostMapping("/managed-models/test")
    public ApiResponse<CloudLlmProxyPort.ProbeModelResult> testManagedModel(
            @RequestBody SaasBillingApplicationService.TestManagedModelCommand cmd
    ) {
        requirePlatformAdminOrLocalDev(AuthContext.require());
        return ApiResponse.ok(billingService.testManagedModel(cmd));
    }

    @PostMapping("/managed-models/batch-import")
    public ApiResponse<SaasBillingApplicationService.BatchImportProviderResult> batchImportManagedModels(
            @RequestBody SaasBillingApplicationService.BatchImportProviderCommand cmd
    ) {
        requirePlatformAdminOrLocalDev(AuthContext.require());
        return ApiResponse.ok(billingService.batchImportProviderModels(cmd));
    }

    @GetMapping("/channels")
    public ApiResponse<List<SaasBillingApplicationService.UpstreamChannelView>> listChannels(
            @RequestParam(value = "modelId", required = false) String modelId
    ) {
        requirePlatformAdminOrLocalDev(AuthContext.require());
        return ApiResponse.ok(billingService.listChannels(modelId));
    }

    @PostMapping("/channels")
    public ApiResponse<SaasBillingApplicationService.UpstreamChannelView> upsertChannel(
            @RequestBody SaasBillingApplicationService.UpsertChannelCommand cmd
    ) {
        requirePlatformAdminOrLocalDev(AuthContext.require());
        return ApiResponse.ok(billingService.upsertChannel(cmd));
    }

    @DeleteMapping("/channels/{id}")
    public ApiResponse<Void> deleteChannel(@PathVariable("id") String id) {
        requirePlatformAdminOrLocalDev(AuthContext.require());
        billingService.deleteChannel(id);
        return ApiResponse.ok(null);
    }

    @PostMapping("/channels/{id}/reset-health")
    public ApiResponse<SaasBillingApplicationService.UpstreamChannelView> resetChannelHealth(
            @PathVariable("id") String id
    ) {
        requirePlatformAdminOrLocalDev(AuthContext.require());
        return ApiResponse.ok(billingService.resetChannelHealth(id));
    }

    @GetMapping("/distribution-policies")
    public ApiResponse<List<ModelDistributionPolicy>> listDistributionPolicies(
            @RequestParam(value = "tenantId", required = false) String tenantId
    ) {
        requirePlatformAdminOrLocalDev(AuthContext.require());
        return ApiResponse.ok(billingService.listDistributionPolicies(tenantId));
    }

    @PostMapping("/distribution-policies")
    public ApiResponse<ModelDistributionPolicy> upsertDistributionPolicy(
            @RequestBody SaasBillingApplicationService.UpsertDistributionPolicyCommand cmd
    ) {
        requirePlatformAdminOrLocalDev(AuthContext.require());
        return ApiResponse.ok(billingService.upsertDistributionPolicy(cmd));
    }

    @DeleteMapping("/distribution-policies/{id}")
    public ApiResponse<Void> deleteDistributionPolicy(@PathVariable("id") String id) {
        requirePlatformAdminOrLocalDev(AuthContext.require());
        billingService.deleteDistributionPolicy(id);
        return ApiResponse.ok(null);
    }

    private void requirePlatformAdminOrLocalDev(AuthContext.Principal principal) {
        if (principal.isAdmin() || (principal.localSkip() && !properties.isBackendMode())) {
            return;
        }
        throw new DomainException(
                ErrorCode.FORBIDDEN,
                "error.billing.admin_required",
                "Platform administrator privileges are required"
        );
    }
}
