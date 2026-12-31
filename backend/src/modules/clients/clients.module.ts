import { Module } from '@nestjs/common';
import { ClientsService } from './clients.service';
import { ProjectsService } from './projects.service';
import { ClientsController } from './clients.controller';
import { ClientRepository } from './client.repository';
import { ProjectRepository } from './project.repository';
import { ProjectsController } from './projects.controller';

/**
 * The guards come from the global `AuthModule`. They are not re-declared
 * here: a module that both provides a guard and is imported by another
 * module registers that guard twice in the importing module's scope, which
 * Nest reports as a circular dependency.
 *
 * The clients and the projects are separate services with separate
 * controllers: a project has its own lifecycle, and its own rules about
 * what may be deleted.
 *
 * **The controller order matters.** Both controllers are mounted on
 * `/api/clients`, and routes are matched in the order they are
 * registered. `ProjectsController` owns the literal segment `/clients/projects`,
 * and `ClientsController` owns the parameterised `/clients/:id`, so the
 * literal one has to be registered first, or `/api/clients/projects` is
 * read as a client with the id "projects" and the project list disappears.
 */
@Module({
  providers: [ClientsService, ProjectsService, ClientRepository, ProjectRepository],
  controllers: [ProjectsController, ClientsController],
  exports: [ClientsService, ClientRepository, ProjectsService],
})
export class ClientsModule {}
