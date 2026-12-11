package dev.flow;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpStatus;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.core.userdetails.User;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.provisioning.InMemoryUserDetailsManager;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.HttpStatusEntryPoint;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@Configuration
class Security {
    @Bean
    UserDetailsService operator(@Value("${FLOW_PASSWORD:}") String password) {
        if (password.isBlank() || password.length() < 16
                || password.getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 72) {
            throw new IllegalStateException("Set FLOW_PASSWORD to 16–72 ASCII characters.");
        }
        return new InMemoryUserDetailsManager(User.withUsername("operator")
                .password("{bcrypt}" + new BCryptPasswordEncoder(12).encode(password))
                .roles("OPERATOR").build());
    }

    @Bean
    SecurityFilterChain access(HttpSecurity http) throws Exception {
        var paths = PathPatternRequestMatcher.withDefaults();
        var unauthorized = new HttpStatusEntryPoint(HttpStatus.UNAUTHORIZED);
        return http.authorizeHttpRequests(auth -> auth
                    .requestMatchers("/health").permitAll()
                    .anyRequest().authenticated())
                .exceptionHandling(e -> e
                    .defaultAuthenticationEntryPointFor(unauthorized, paths.matcher("/runs/**"))
                    .defaultAuthenticationEntryPointFor(unauthorized, paths.matcher("/session")))
                .formLogin(login -> login.defaultSuccessUrl("/", true).permitAll())
                .logout(logout -> logout.logoutSuccessUrl("/login?logout"))
                .build();
    }
}

@RestController
class SessionApi {
    @GetMapping("/session")
    CsrfToken token(CsrfToken token) {
        return token;
    }

    @GetMapping("/health")
    String health() {
        return "ok";
    }
}
