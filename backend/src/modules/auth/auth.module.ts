import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtVerifierService } from './jwt-verifier.service';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { SessionController } from './session.controller';
import { SessionService } from './session.service';
import { IdentityRepository } from './identity.repository';
import { ClientsModule } from '../clients/clients.module';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { ApiThrottleGuard } from '../../common/throttle';
import { AuthenticationFailureLimit } from '../../common/authentication-failure-limit';

/**
 * Global because the authentication service is used across every module.
 *
 * The guards are registered here, once, as global guards, so a route is
 * authenticated, counted and role-checked unless it opts out with
 * `@Public()`. A controller therefore cannot be added without
 * authentication by forgetting a decorator, and `@Roles()` cannot be
 * written without the guard that enforces it.
 */
@Global()
@Module({
  imports: [ClientsModule],
  providers: [
    JwtVerifierService,
    AuthService,
    IdentityRepository,
    /**
     * The order matters.
     *
     * The first resolves the principal onto the request. The second
     * counts the request against that principal, so it has to come after
     * the first: a limit per user is only a limit per user if the user is
     * known. The third reads the role and refuses the request if the
     * caller does not have it.
     */
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: ApiThrottleGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    /**
     * The window of refused credentials.
     *
     * It is a provider of its own rather than part of the guard because
     * the count has to outlive the request that made it: the refusals
     * are counted against an address, and the next request from that
     * address is a different request.
     */
    AuthenticationFailureLimit,
    SessionService,
  ],
  controllers: [AuthController, SessionController],
  exports: [AuthService],
})
export class AuthModule {}
