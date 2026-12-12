package com.smartchain.config;

import com.smartchain.entity.User;
import com.smartchain.repository.mysql.UserRepository;
import com.smartchain.service.JwtService;
import io.jsonwebtoken.Claims;
import org.springframework.context.annotation.Configuration;
import org.springframework.messaging.Message;
import org.springframework.messaging.MessageChannel;
import org.springframework.messaging.simp.config.ChannelRegistration;
import org.springframework.messaging.simp.config.MessageBrokerRegistry;
import org.springframework.messaging.simp.stomp.StompCommand;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.messaging.support.ChannelInterceptor;
import org.springframework.messaging.support.MessageHeaderAccessor;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.web.socket.config.annotation.EnableWebSocketMessageBroker;
import org.springframework.web.socket.config.annotation.StompEndpointRegistry;
import org.springframework.web.socket.config.annotation.WebSocketMessageBrokerConfigurer;

import java.security.Principal;
import java.util.List;
import java.util.Optional;

@Configuration
@EnableWebSocketMessageBroker
public class WebSocketConfig implements WebSocketMessageBrokerConfigurer {

    private final JwtService jwtService;
    private final UserRepository userRepository;

    public WebSocketConfig(JwtService jwtService, UserRepository userRepository) {
        this.jwtService = jwtService;
        this.userRepository = userRepository;
    }

    @Override
    public void configureMessageBroker(MessageBrokerRegistry config) {
        config.enableSimpleBroker("/topic");
        config.setApplicationDestinationPrefixes("/app");
    }

    @Override
    public void registerStompEndpoints(StompEndpointRegistry registry) {
        registry.addEndpoint("/ws-smartchain")
                .setAllowedOriginPatterns("*")
                .withSockJS();
        registry.addEndpoint("/ws-smartchain")
                .setAllowedOriginPatterns("*");
    }

    @Override
    public void configureClientInboundChannel(ChannelRegistration registration) {
        registration.interceptors(new ChannelInterceptor() {
            @Override
            public Message<?> preSend(Message<?> message, MessageChannel channel) {
                StompHeaderAccessor accessor = MessageHeaderAccessor.getAccessor(message, StompHeaderAccessor.class);
                if (accessor == null || accessor.getCommand() == null) {
                    return message;
                }
                StompCommand cmd = accessor.getCommand();
                if (StompCommand.CONNECT.equals(cmd)) {
                    String authHeader = accessor.getFirstNativeHeader("Authorization");
                    if (authHeader == null || authHeader.isBlank()) {
                        authHeader = accessor.getFirstNativeHeader("authorization");
                    }
                    if (authHeader == null || !authHeader.startsWith("Bearer ")) {
                        throw new IllegalArgumentException("UNAUTHORIZED_WS: Missing Bearer token on STOMP CONNECT");
                    }
                    String token = authHeader.substring(7).trim();
                    Claims claims = jwtService.parseToken(token);
                    String username = claims.getSubject();
                    Optional<User> userOpt = username != null ? userRepository.findByUsernameIgnoreCase(username) : Optional.empty();
                    if (userOpt.isEmpty() || !Boolean.TRUE.equals(userOpt.get().getIsActive())) {
                        throw new IllegalArgumentException("UNAUTHORIZED_WS: Inactive or unknown account");
                    }
                    String liveRole = userOpt.get().getRoleName();
                    UsernamePasswordAuthenticationToken principal = new UsernamePasswordAuthenticationToken(
                            userOpt.get().getUsername(),
                            null,
                            List.of(new SimpleGrantedAuthority("ROLE_" + liveRole))
                    );
                    accessor.setUser(principal);
                } else if (StompCommand.SUBSCRIBE.equals(cmd)) {
                    Principal user = accessor.getUser();
                    if (user == null) {
                        throw new IllegalArgumentException("UNAUTHORIZED_WS: Unauthenticated SUBSCRIBE rejected");
                    }
                    String dest = accessor.getDestination();
                    if (dest != null && dest.startsWith("/topic/pos-alerts")) {
                        boolean allowedPos = (user instanceof UsernamePasswordAuthenticationToken auth)
                                && auth.getAuthorities().stream().anyMatch(a ->
                                        "ROLE_ADMIN".equals(a.getAuthority()) || "ROLE_CASHIER".equals(a.getAuthority()));
                        if (!allowedPos) {
                            throw new IllegalArgumentException("FORBIDDEN_WS: Role cannot subscribe to /topic/pos-alerts");
                        }
                    }
                } else if (StompCommand.SEND.equals(cmd)) {
                    // Ngăn client gửi trực tiếp frame giả mạo vào broker /topic/*
                    String dest = accessor.getDestination();
                    if (dest == null || dest.startsWith("/topic/")) {
                        throw new IllegalArgumentException("FORBIDDEN_WS: Direct client publish to /topic/* is forbidden");
                    }
                }
                return message;
            }
        });
    }
}
