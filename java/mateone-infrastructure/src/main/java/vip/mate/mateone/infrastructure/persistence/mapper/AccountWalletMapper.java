package vip.mate.mateone.infrastructure.persistence.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Update;
import vip.mate.mateone.infrastructure.persistence.po.AccountWalletPO;

public interface AccountWalletMapper extends BaseMapper<AccountWalletPO> {

    @Update("""
            UPDATE account_wallets
            SET balance_usd_micros = balance_usd_micros - #{reserveMicros},
                reserved_usd_micros = reserved_usd_micros + #{reserveMicros},
                updated_at = #{updatedAt}
            WHERE account_id = #{accountId}
              AND balance_usd_micros >= #{reserveMicros}
            """)
    int atomicReserveCredits(
            @Param("accountId") String accountId,
            @Param("reserveMicros") long reserveMicros,
            @Param("updatedAt") long updatedAt
    );

    @Update("""
            UPDATE account_wallets
            SET balance_usd_micros = balance_usd_micros + CASE WHEN reserved_usd_micros >= #{reserveMicros} THEN #{reserveMicros} ELSE reserved_usd_micros END,
                reserved_usd_micros = CASE WHEN reserved_usd_micros >= #{reserveMicros} THEN reserved_usd_micros - #{reserveMicros} ELSE 0 END,
                updated_at = #{updatedAt}
            WHERE account_id = #{accountId}
            """)
    int atomicReleaseReservation(
            @Param("accountId") String accountId,
            @Param("reserveMicros") long reserveMicros,
            @Param("updatedAt") long updatedAt
    );

    @Update("""
            UPDATE account_wallets
            SET balance_usd_micros = CASE
                    WHEN (balance_usd_micros + CASE WHEN reserved_usd_micros >= #{reservedMicros} THEN #{reservedMicros} ELSE reserved_usd_micros END) >= #{actualCostMicros}
                    THEN (balance_usd_micros + CASE WHEN reserved_usd_micros >= #{reservedMicros} THEN #{reservedMicros} ELSE reserved_usd_micros END) - #{actualCostMicros}
                    ELSE 0
                END,
                reserved_usd_micros = CASE WHEN reserved_usd_micros >= #{reservedMicros} THEN reserved_usd_micros - #{reservedMicros} ELSE 0 END,
                total_spent_usd_micros = total_spent_usd_micros + #{actualCostMicros},
                updated_at = #{updatedAt}
            WHERE account_id = #{accountId}
            """)
    int atomicSettleDebit(
            @Param("accountId") String accountId,
            @Param("reservedMicros") long reservedMicros,
            @Param("actualCostMicros") long actualCostMicros,
            @Param("updatedAt") long updatedAt
    );

    @Update("""
            UPDATE account_wallets
            SET balance_usd_micros = balance_usd_micros + #{amountMicros},
                total_recharged_usd_micros = total_recharged_usd_micros + #{amountMicros},
                plan_tier = #{planTier},
                updated_at = #{updatedAt}
            WHERE account_id = #{accountId}
            """)
    int atomicCreditWallet(
            @Param("accountId") String accountId,
            @Param("amountMicros") long amountMicros,
            @Param("planTier") String planTier,
            @Param("updatedAt") long updatedAt
    );
}
