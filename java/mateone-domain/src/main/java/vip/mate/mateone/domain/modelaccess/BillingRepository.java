package vip.mate.mateone.domain.modelaccess;

import java.util.List;
import java.util.Optional;

public interface BillingRepository {

    Optional<AccountWallet> findWalletByAccountId(String accountId);

    AccountWallet saveWallet(AccountWallet wallet);

    boolean atomicReserveCredits(String accountId, long reserveMicros, long updatedAt);

    void atomicReleaseReservation(String accountId, long reserveMicros, long updatedAt);

    long atomicSettleDebit(String accountId, long reservedMicros, long actualCostMicros, long updatedAt);

    AccountWallet atomicCreditWallet(String accountId, long amountMicros, String nextPlanTier, long updatedAt);

    CreditLedgerEntry saveLedgerEntry(CreditLedgerEntry entry);

    List<CreditLedgerEntry> findLedgerByAccountId(String accountId, int limit);

    List<ManagedCloudModel> findAllManagedModels();

    Optional<ManagedCloudModel> findManagedModelById(String id);

    Optional<ManagedCloudModel> findManagedModelByModelId(String modelId);

    ManagedCloudModel saveManagedModel(ManagedCloudModel model);

    void deleteManagedModelById(String id);
}
