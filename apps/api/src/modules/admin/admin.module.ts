import { Module } from '@nestjs/common';
import { AdminUsersService } from './admin-users.service';
import { AdminAccessService } from './admin-access.service';
import { AdminAuditService } from './admin-audit.service';
import { AuditLogRepository } from './audit-log.repository';
import { ClientAccessRepository } from './client-access.repository';
import { UserRepository } from './user.repository';
import { AdminController } from './admin.controller';
import { ClientsModule } from '../clients/clients.module';

/**
 * The admin console.
 *
 * Three services, one responsibility each (the people, their access, and the
 * audit log) over a single controller that is a thin adapter between the
 * HTTP surface and those services.
 *
 * Each service has a repository behind it: the rows of the tables it
 * works with live there, and the service holds the policy.
 */
@Module({
  imports: [ClientsModule],
  providers: [
    AdminUsersService,
    AdminAccessService,
    AdminAuditService,
    UserRepository,
    ClientAccessRepository,
    AuditLogRepository,
  ],
  controllers: [AdminController],
})
export class AdminModule {}
