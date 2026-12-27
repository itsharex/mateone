package vip.mate.mateone.infrastructure.persistence.adapter;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import org.springframework.stereotype.Repository;
import vip.mate.mateone.domain.identity.PasswordResetToken;
import vip.mate.mateone.domain.identity.PasswordResetTokenRepository;
import vip.mate.mateone.infrastructure.persistence.mapper.PasswordResetTokenMapper;
import vip.mate.mateone.infrastructure.persistence.po.PasswordResetTokenPO;

import java.util.Optional;

@Repository
public class PasswordResetTokenRepositoryAdapter implements PasswordResetTokenRepository {

    private final PasswordResetTokenMapper mapper;

    public PasswordResetTokenRepositoryAdapter(PasswordResetTokenMapper mapper) {
        this.mapper = mapper;
    }

    @Override
    public PasswordResetToken save(PasswordResetToken token) {
        PasswordResetTokenPO po = new PasswordResetTokenPO();
        po.setId(token.id());
        po.setAccountId(token.accountId());
        po.setTokenHash(token.tokenHash());
        po.setUsed(token.used());
        po.setExpiresAt(token.expiresAt());
        po.setCreatedAt(token.createdAt());
        if (mapper.selectById(token.id()) == null) {
            mapper.insert(po);
        } else {
            mapper.updateById(po);
        }
        return token;
    }

    @Override
    public Optional<PasswordResetToken> findByTokenHash(String tokenHash) {
        if (tokenHash == null || tokenHash.isBlank()) {
            return Optional.empty();
        }
        PasswordResetTokenPO po = mapper.selectOne(new LambdaQueryWrapper<PasswordResetTokenPO>()
                .eq(PasswordResetTokenPO::getTokenHash, tokenHash.trim())
                .last("LIMIT 1"));
        return Optional.ofNullable(po).map(p -> new PasswordResetToken(
                p.getId(),
                p.getAccountId(),
                p.getTokenHash(),
                p.isUsed(),
                p.getExpiresAt(),
                p.getCreatedAt()
        ));
    }

    @Override
    public void invalidateActiveByAccountId(String accountId) {
        if (accountId == null || accountId.isBlank()) {
            return;
        }
        mapper.update(null, new LambdaUpdateWrapper<PasswordResetTokenPO>()
                .eq(PasswordResetTokenPO::getAccountId, accountId.trim())
                .eq(PasswordResetTokenPO::isUsed, false)
                .set(PasswordResetTokenPO::isUsed, true));
    }
}
