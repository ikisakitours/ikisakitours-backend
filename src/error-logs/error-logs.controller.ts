import {
  Controller,
  Get,
  Patch,
  Delete,
  Param,
  Query,
  Body,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ErrorLogsService } from './error-logs.service';
import { AdminAuthGuard } from '../admin-auth/admin-auth.guard';
import { RolesGuard } from '../admin-auth/roles.guard';
import { Roles } from '../admin-auth/roles.decorator';
import { AdminRole } from '../admin-auth/roles.enum';
import { QueryErrorLogsDto, ResolveErrorLogDto } from './dto/error-logs.dto';

@Controller('error-logs')
@UseGuards(AdminAuthGuard, RolesGuard)
@Roles(AdminRole.SUPER_ADMIN)
export class ErrorLogsController {
  constructor(private readonly errorLogsService: ErrorLogsService) {}

  @Get()
  async findAll(@Query() query: QueryErrorLogsDto) {
    return this.errorLogsService.findAll(query);
  }

  @Get(':id')
  async findOne(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.errorLogsService.findOne(id);
  }

  @Patch(':id/resolve')
  async setResolved(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ResolveErrorLogDto,
  ) {
    return this.errorLogsService.setResolved(id, dto.resolved);
  }

  @Delete('clear')
  async clearLogs(@Query('onlyResolved') onlyResolved?: string) {
    return this.errorLogsService.clearLogs(onlyResolved !== 'false');
  }
}
