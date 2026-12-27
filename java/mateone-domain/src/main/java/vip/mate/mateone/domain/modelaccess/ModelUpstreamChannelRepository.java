package vip.mate.mateone.domain.modelaccess;

import java.util.List;
import java.util.Optional;

public interface ModelUpstreamChannelRepository {

    List<ModelUpstreamChannel> findAll();

    List<ModelUpstreamChannel> findByModelId(String modelId);

    Optional<ModelUpstreamChannel> findById(String id);

    ModelUpstreamChannel save(ModelUpstreamChannel channel);

    void deleteById(String id);
}
