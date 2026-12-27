package vip.mate.mateone.infrastructure.persistence.adapter;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import org.springframework.stereotype.Repository;
import vip.mate.mateone.domain.identity.RefreshToken;
import vip.mate.mateone.domain.identity.RefreshTokenRepository;
import vip.mate.mateone.infrastructure.persistence.mapper.RefreshTokenMapper;
import vip.mate.mateone.infrastructure.persistence.po.RefreshTokenPO;

import java.util.Optional;

@Repository
public class RefreshTokenRepositoryAdapter implements RefreshTokenRepository {

    private final RefreshTokenMapper mapper;

    public RefreshTokenRepositoryAdapter(RefreshTokenMapper mapper) {
        this.mapper = mapper;
    }

    @Override
    public RefreshToken save(RefreshToken token) {
        RefreshTokenPO po = toPO(token);
        if (mapper.selectById(token.id()) == null) {
            mapper.insert(po);
        } else {
            mapper.updateById(po);
        }
        return token;
    }

    @Override
    public Optional<RefreshToken> findByTokenHash(String tokenHash) {
        if (tokenHash == null || tokenHash.isBlank()) {
            return Optional.empty();
        }
        RefreshTokenPO po = mapper.selectOne(new LambdaQueryWrapper<RefreshTokenPO>()
                .eq(RefreshTokenPO::getTokenHash, tokenHash.trim())
                .last("LIMIT 1"));
        return Optional.ofNullable(po).map(RefreshTokenRepositoryAdapter::toDomain);
    }

    @Override
    public void revokeFamily(String familyId) {
        if (familyId == null || familyId.isBlank()) {
            return;
        }
        mapper.update(null, new LambdaUpdateWrapper<RefreshTokenPO>()
                .eq(RefreshTokenPO::getFamilyId, familyId.trim())
                .set(RefreshTokenPO::isRevoked, true));
    }

    @Override
    public void revokeAllByAccountId(String accountId) {
        if (accountId == null || accountId.isBlank()) {
            return;
        }
        mapper.update(null, new LambdaUpdateWrapper<RefreshTokenPO>()
                .eq(RefreshTokenPO::getAccountId, accountId.trim())
                .set(RefreshTokenPO::isRevoked, true));
    }

    private static RefreshTokenPO toPO(RefreshToken t) {
        RefreshTokenPO po = new RefreshTokenPO();
        po.setId(t.id());
        po.setAccountId(t.accountId());
        po.setTokenHash(t.tokenHash());
        po.setFamilyId(t.familyId());
        po.setReplacedById(t.replacedById());
        po.setRevoked(t.revoked());
        po.setExpiresAt(t.expiresAt());
        po.setCreatedAt(t.createdAt());
        po.setLastUsedAt(t.lastUsedAt());
        return po;
    }

    private static RefreshToken toDomain(RefreshTokenPO po) {
        return new RefreshToken(
                po.getId(),
                po.getAccountId(),
                po.getTokenHash(),
                po.getFamilyId(),
                po.getReplacedById(),
                po.isRevoked(),
                po.getExpiresAt(),
                po.getCreatedAt(),
                po.getLastUsedAt()
        );
    }
}
