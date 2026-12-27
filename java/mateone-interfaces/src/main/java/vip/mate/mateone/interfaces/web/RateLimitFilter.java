package vip.mate.mateone.interfaces.web;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import vip.mate.mateone.domain.security.TokenBucketRateLimiter;
import vip.mate.mateone.infrastructure.config.MateOneProperties;

import java.io.IOException;
import java.util.Set;

@Component
@Order(20)
public class RateLimitFilter extends OncePerRequestFilter {

    private static final Set<String> AUTH_LIMITED_PATHS = Set.of(
            "/api/v1/auth/login",
            "/api/v1/auth/register",
            "/api/v1/auth/refresh",
            "/api/v1/auth/password-reset/request",
            "/api/v1/auth/password-reset/confirm"
    );

    private final TokenBucketRateLimiter limiter = new TokenBucketRateLimiter(1000.0, 200.0);
    private final TokenBucketRateLimiter authLimiter;

    public RateLimitFilter() {
        this(new MateOneProperties());
    }

    @Autowired
    public RateLimitFilter(MateOneProperties properties) {
        double capacity = properties != null && properties.getSecurity() != null
                ? properties.getSecurity().getAuthRateLimitCapacity()
                : 20.0;
        double refill = properties != null && properties.getSecurity() != null
                ? properties.getSecurity().getAuthRateLimitRefillPerSecond()
                : 0.5;
        this.authLimiter = new TokenBucketRateLimiter(capacity, refill);
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain
    ) throws ServletException, IOException {
        String path = request.getRequestURI();
        String clientIp = request.getRemoteAddr() == null ? "anon" : request.getRemoteAddr();
        long nowNanos = System.nanoTime();

        if (path != null && AUTH_LIMITED_PATHS.contains(path)) {
            long authRemaining = authLimiter.tryConsume("auth:" + clientIp, nowNanos);
            if (authRemaining < 0L) {
                writeRateLimited(response);
                return;
            }
            response.setHeader("X-Auth-RateLimit-Remaining", Long.toString(authRemaining));
        }

        AuthContext.Principal principal = AuthContext.get();
        String key = principal == null ? null : principal.accountId();
        if (key == null || key.isBlank()) {
            key = clientIp;
        }
        long remaining = limiter.tryConsume(key, nowNanos);
        if (remaining < 0L) {
            writeRateLimited(response);
            return;
        }
        response.setHeader("X-RateLimit-Remaining", Long.toString(remaining));
        filterChain.doFilter(request, response);
    }

    private static void writeRateLimited(HttpServletResponse response) throws IOException {
        response.setStatus(HttpStatus.TOO_MANY_REQUESTS.value());
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        response.setCharacterEncoding("UTF-8");
        response.getWriter().write("{\"success\":false,\"code\":\"RATE_LIMITED\",\"message\":\"Rate limit exceeded\"}");
    }
}
