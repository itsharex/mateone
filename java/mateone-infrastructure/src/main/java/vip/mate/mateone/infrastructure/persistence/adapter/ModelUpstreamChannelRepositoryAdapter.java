package vip.mate.mateone.infrastructure.persistence.adapter;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import org.springframework.stereotype.Repository;
import vip.mate.mateone.domain.modelaccess.ModelUpstreamChannel;
import vip.mate.mateone.domain.modelaccess.ModelUpstreamChannelRepository;
import vip.mate.mateone.infrastructure.persistence.mapper.ModelUpstreamChannelMapper;
import vip.mate.mateone.infrastructure.persistence.po.ModelUpstreamChannelPO;

import java.util.List;
import java.util.Optional;

@Repository
public class ModelUpstreamChannelRepositoryAdapter implements ModelUpstreamChannelRepository {

    private final ModelUpstreamChannelMapper mapper;

    public ModelUpstreamChannelRepositoryAdapter(ModelUpstreamChannelMapper mapper) {
        this.mapper = mapper;
    }

    @Override
    public List<ModelUpstreamChannel> findAll() {
        return mapper.selectList(new LambdaQueryWrapper<ModelUpstreamChannelPO>()
                        .orderByAsc(ModelUpstreamChannelPO::getModelId)
                        .orderByAsc(ModelUpstreamChannelPO::getPriority))
                .stream()
                .map(ModelUpstreamChannelRepositoryAdapter::toDomain)
                .toList();
    }

    @Override
    public List<ModelUpstreamChannel> findByModelId(String modelId) {
        return mapper.selectList(new LambdaQueryWrapper<ModelUpstreamChannelPO>()
                        .eq(ModelUpstreamChannelPO::getModelId, modelId)
                        .orderByAsc(ModelUpstreamChannelPO::getPriority))
                .stream()
                .map(ModelUpstreamChannelRepositoryAdapter::toDomain)
                .toList();
    }

    @Override
    public Optional<ModelUpstreamChannel> findById(String id) {
        return Optional.ofNullable(mapper.selectById(id))
                .map(ModelUpstreamChannelRepositoryAdapter::toDomain);
    }

    @Override
    public ModelUpstreamChannel save(ModelUpstreamChannel c) {
        ModelUpstreamChannelPO po = toPO(c);
        if (mapper.selectById(c.id()) == null) {
            mapper.insert(po);
        } else {
            mapper.updateById(po);
        }
        return c;
    }

    @Override
    public void deleteById(String id) {
        mapper.deleteById(id);
    }

    private static ModelUpstreamChannelPO toPO(ModelUpstreamChannel c) {
        ModelUpstreamChannelPO po = new ModelUpstreamChannelPO();
        po.setId(c.id());
        po.setModelId(c.modelId());
        po.setChannelName(c.channelName());
        po.setVendor(c.vendor());
        po.setProtocolType(c.protocolType());
        po.setUpstreamBaseUrl(c.upstreamBaseUrl());
        po.setUpstreamModelId(c.upstreamModelId());
        po.setApiKeyEncrypted(c.apiKeyEncrypted());
        po.setWeight(c.weight());
        po.setPriority(c.priority());
        po.setRegion(c.region());
        po.setRpmLimit(c.rpmLimit());
        po.setEnabled(c.enabled());
        po.setHealthStatus(c.healthStatus());
        po.setConsecutiveFailures(c.consecutiveFailures());
        po.setCooldownUntil(c.cooldownUntil());
        po.setLastError(c.lastError());
        po.setLastUsedAt(c.lastUsedAt());
        po.setCreatedAt(c.createdAt());
        po.setUpdatedAt(c.updatedAt());
        return po;
    }

    private static ModelUpstreamChannel toDomain(ModelUpstreamChannelPO po) {
        return new ModelUpstreamChannel(
                po.getId(),
                po.getModelId(),
                po.getChannelName(),
                po.getVendor(),
                po.getProtocolType(),
                po.getUpstreamBaseUrl(),
                po.getUpstreamModelId(),
                po.getApiKeyEncrypted(),
                po.getWeight(),
                po.getPriority(),
                po.getRegion(),
                po.getRpmLimit(),
                po.isEnabled(),
                po.getHealthStatus(),
                po.getConsecutiveFailures(),
                po.getCooldownUntil(),
                po.getLastError(),
                po.getLastUsedAt(),
                po.getCreatedAt(),
                po.getUpdatedAt()
        );
    }
}
