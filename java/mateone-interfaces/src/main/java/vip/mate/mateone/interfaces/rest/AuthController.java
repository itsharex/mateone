package vip.mate.mateone.interfaces.rest;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import vip.mate.mateone.application.auth.AuthApplicationService;
import vip.mate.mateone.domain.shared.DomainException;
import vip.mate.mateone.domain.shared.ErrorCode;
import vip.mate.mateone.infrastructure.config.MateOneProperties;
import vip.mate.mateone.interfaces.web.ApiResponse;
import vip.mate.mateone.interfaces.web.AuthContext;
import vip.mate.mateone.interfaces.web.LocaleContext;

@RestController
@RequestMapping("/api/v1/auth")
public class AuthController {

    public record RegisterRequest(String username, String email, String password, String displayName, String region) {
    }

    public record LoginRequest(String username, String email, String identifier, String password) {
        public LoginRequest(String username, String password) {
            this(username, null, null, password);
        }
    }

    public record RefreshRequest(String refreshToken) {
    }

    public record LogoutRequest(String refreshToken, Boolean allSessions) {
    }

    public record ChangePasswordRequest(String currentPassword, String newPassword) {
    }

    public record PasswordResetRequestBody(String identifier, String email, String username) {
        String resolvedIdentifier() {
            if (identifier != null && !identifier.isBlank()) return identifier;
            if (email != null && !email.isBlank()) return email;
            return username;
        }
    }

    public record ConfirmPasswordResetRequest(String resetToken, String newPassword) {
    }

    public record UpdateProfileRequest(String displayName, String email, String region) {
    }

    public record LocalSkipRequest(String deviceName, String platform) {
    }

    private final AuthApplicationService authService;
    private final MateOneProperties properties;

    public AuthController(AuthApplicationService authService) {
        this(authService, new MateOneProperties());
    }

    @Autowired
    public AuthController(AuthApplicationService authService, MateOneProperties properties) {
        this.authService = authService;
        this.properties = properties != null ? properties : new MateOneProperties();
    }

    @PostMapping("/register")
    public ApiResponse<AuthApplicationService.AuthTokensResult> register(@RequestBody RegisterRequest req) {
        return ApiResponse.ok(authService.register(new AuthApplicationService.RegisterCommand(
                req.username(),
                req.email(),
                req.password(),
                req.displayName(),
                req.region(),
                LocaleContext.get().code()
        )));
    }

    @PostMapping("/login")
    public ApiResponse<AuthApplicationService.AuthTokensResult> login(@RequestBody LoginRequest req) {
        return ApiResponse.ok(authService.login(new AuthApplicationService.LoginCommand(
                req.username(),
                req.email(),
                req.identifier(),
                req.password()
        )));
    }

    @PostMapping("/refresh")
    public ApiResponse<AuthApplicationService.AuthTokensResult> refresh(@RequestBody RefreshRequest req) {
        return ApiResponse.ok(authService.refresh(req.refreshToken()));
    }

    @PostMapping("/logout")
    public ApiResponse<Void> logout(@RequestBody(required = false) LogoutRequest req) {
        authService.logout(
                AuthContext.requireAccountId(),
                new AuthApplicationService.LogoutCommand(
                        req != null ? req.refreshToken() : null,
                        req != null && Boolean.TRUE.equals(req.allSessions())
                )
        );
        return ApiResponse.ok(null);
    }

    @PostMapping("/logout-all")
    public ApiResponse<Void> logoutAll() {
        authService.logoutAll(AuthContext.requireAccountId());
        return ApiResponse.ok(null);
    }

    @PostMapping("/change-password")
    public ApiResponse<AuthApplicationService.AuthTokensResult> changePassword(
            @RequestBody ChangePasswordRequest req
    ) {
        return ApiResponse.ok(authService.changePassword(
                AuthContext.requireAccountId(),
                new AuthApplicationService.ChangePasswordCommand(
                        req != null ? req.currentPassword() : null,
                        req != null ? req.newPassword() : null
                )
        ));
    }

    @PostMapping("/password-reset/request")
    public ApiResponse<AuthApplicationService.PasswordResetRequestResult> requestPasswordReset(
            @RequestBody PasswordResetRequestBody req
    ) {
        return ApiResponse.ok(authService.requestPasswordReset(req != null ? req.resolvedIdentifier() : null));
    }

    @PostMapping("/password-reset/confirm")
    public ApiResponse<Void> confirmPasswordReset(@RequestBody ConfirmPasswordResetRequest req) {
        authService.confirmPasswordReset(new AuthApplicationService.ConfirmPasswordResetCommand(
                req != null ? req.resetToken() : null,
                req != null ? req.newPassword() : null
        ));
        return ApiResponse.ok(null);
    }

    @PostMapping("/local-skip")
    public ApiResponse<AuthApplicationService.AuthTokensResult> localSkip(
            @RequestBody(required = false) LocalSkipRequest req
    ) {
        if (properties.getSecurity() != null && !properties.getSecurity().isLocalSkipEnabled()) {
            throw new DomainException(
                    ErrorCode.FORBIDDEN,
                    ErrorCode.FORBIDDEN.messageKey(),
                    "Local skip login is disabled on this server"
            );
        }
        String deviceName = req != null ? req.deviceName() : null;
        String platform = req != null ? req.platform() : null;
        return ApiResponse.ok(authService.localSkip(new AuthApplicationService.LocalSkipCommand(
                deviceName, platform, LocaleContext.get().code()
        )));
    }

    @GetMapping("/me")
    public ApiResponse<AuthApplicationService.AccountProfile> me() {
        return ApiResponse.ok(authService.getProfile(AuthContext.requireAccountId()));
    }

    @PatchMapping("/me")
    public ApiResponse<AuthApplicationService.AccountProfile> updateMe(
            @RequestBody UpdateProfileRequest req
    ) {
        return ApiResponse.ok(authService.updateProfile(
                AuthContext.requireAccountId(),
                new AuthApplicationService.UpdateProfileCommand(
                        req != null ? req.displayName() : null,
                        req != null ? req.email() : null,
                        req != null ? req.region() : null
                )
        ));
    }
}
