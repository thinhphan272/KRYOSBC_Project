package com.smartchain.config;

import jakarta.servlet.http.HttpServletResponse;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;

/**
 * Cấu hình Bảo mật Spring Security 6 + JWT Stateless RBAC cho 7 Actor.
 */
@Configuration
@EnableWebSecurity
@EnableMethodSecurity
public class SecurityConfig {

    private final JwtAuthenticationFilter jwtAuthenticationFilter;

    public SecurityConfig(JwtAuthenticationFilter jwtAuthenticationFilter) {
        this.jwtAuthenticationFilter = jwtAuthenticationFilter;
    }

    @Bean
    public SecurityFilterChain securityFilterChain(HttpSecurity http) throws Exception {
        http
            .cors(Customizer.withDefaults())
            .csrf(AbstractHttpConfigurer::disable)
            .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
            .exceptionHandling(ex -> ex
                .authenticationEntryPoint((request, response, authException) -> {
                    response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
                    response.setContentType("application/json;charset=UTF-8");
                    response.getWriter().write("{\"status\":\"ERROR\",\"error\":\"UNAUTHORIZED\",\"message\":\"Yêu cầu đăng nhập và đính kèm JWT Bearer Token hợp lệ!\"}");
                })
                .accessDeniedHandler((request, response, accessDeniedException) -> {
                    response.setStatus(HttpServletResponse.SC_FORBIDDEN);
                    response.setContentType("application/json;charset=UTF-8");
                    response.getWriter().write("{\"status\":\"ERROR\",\"error\":\"FORBIDDEN_RBAC\",\"message\":\"Vai trò (Role) của bạn không có quyền thực hiện thao tác này!\"}");
                })
            )
            .authorizeHttpRequests(auth -> auth
                // 1. Public Endpoints: Auth, Health, Error, SockJS Handshake (STOMP bảo vệ bằng JWT Interceptor), Public Trace & Profiles
                .requestMatchers("/error", "/api/v1/auth/login", "/api/v1/auth/register", "/api/v1/auth/google", "/api/v1/auth/roles").permitAll()
                .requestMatchers(HttpMethod.GET, "/api/v1/system/health").permitAll()
                .requestMatchers("/ws-smartchain/**").permitAll()
                .requestMatchers(HttpMethod.GET, "/api/v1/trace/**", "/api/v1/profiles/**").permitAll()

                // 2. RBAC Protected Endpoints
                .requestMatchers("/api/v1/auth/users/**").hasAnyRole("ADMIN")
                .requestMatchers(HttpMethod.POST, "/api/v1/auth/change-password").authenticated()
                .requestMatchers("/api/v1/nosql/**").hasAnyRole("ADMIN")
                .requestMatchers("/api/v1/consumer/**").authenticated()
                .requestMatchers("/api/v1/iot/scenario/**").hasRole("ADMIN")
                .requestMatchers("/api/v1/iot/**").hasAnyRole("ADMIN", "LOGISTICS_DRIVER")
                .requestMatchers(HttpMethod.GET, "/api/v1/telemetry/**").authenticated()
                .requestMatchers(HttpMethod.GET, "/api/v1/blockchain/**").authenticated()
                .requestMatchers(HttpMethod.GET, "/api/v1/batches/*/scan-history").hasAnyRole("ADMIN", "PRODUCER", "QC_INSPECTOR")
                .requestMatchers(HttpMethod.GET, "/api/v1/batches/**").authenticated()
                .requestMatchers(HttpMethod.GET, "/api/v1/qc/**").hasAnyRole("ADMIN", "QC_INSPECTOR")
                .requestMatchers(HttpMethod.GET, "/api/v1/shelf/**").hasAnyRole("ADMIN", "SHELF_OPERATOR", "CASHIER", "QC_INSPECTOR")
                .requestMatchers(HttpMethod.GET, "/api/v1/pos/receipts").hasAnyRole("ADMIN", "CASHIER")
                .requestMatchers(HttpMethod.POST, "/api/v1/profiles/**").hasAnyRole("ADMIN")
                .requestMatchers(HttpMethod.PUT, "/api/v1/profiles/**").hasAnyRole("ADMIN")
                .requestMatchers(HttpMethod.DELETE, "/api/v1/profiles/**").hasAnyRole("ADMIN")
                .requestMatchers(HttpMethod.POST, "/api/v1/batches/*/confirm-recall").hasAnyRole("ADMIN", "PRODUCER")
                .requestMatchers(HttpMethod.POST, "/api/v1/batches/*/generate-qr").hasAnyRole("ADMIN", "PRODUCER", "SHELF_OPERATOR")
                .requestMatchers(HttpMethod.POST, "/api/v1/batches/**").hasAnyRole("ADMIN", "PRODUCER")
                .requestMatchers(HttpMethod.PUT, "/api/v1/batches/**").hasAnyRole("ADMIN", "PRODUCER")
                .requestMatchers("/api/v1/driver/assign-batch", "/api/v1/driver/revoke-batch", "/api/v1/driver/approve-door-open", "/api/v1/driver/reset-trip").hasRole("ADMIN")
                .requestMatchers("/api/v1/driver/**").hasAnyRole("ADMIN", "LOGISTICS_DRIVER")
                .requestMatchers(HttpMethod.POST, "/api/v1/qc/approve/**").hasAnyRole("ADMIN", "QC_INSPECTOR")
                .requestMatchers(HttpMethod.POST, "/api/v1/shelf/stock/**").hasAnyRole("ADMIN", "SHELF_OPERATOR")
                .requestMatchers(HttpMethod.POST, "/api/v1/pos/checkout").hasAnyRole("ADMIN", "CASHIER")
                .requestMatchers(HttpMethod.POST, "/api/v1/recall", "/api/v1/admin/recall").hasAnyRole("ADMIN", "QC_INSPECTOR")
                .anyRequest().authenticated()
            )
            .addFilterBefore(jwtAuthenticationFilter, UsernamePasswordAuthenticationFilter.class);

        return http.build();
    }
}
