import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';

export class QueryErrorLogsDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @IsString()
  @IsIn(['CRITICAL', 'ERROR', 'WARN', 'critical', 'error', 'warn'])
  severity?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  statusCode?: number;

  @IsOptional()
  @IsString()
  method?: string;

  @IsOptional()
  @IsString()
  @IsIn(['true', 'false'])
  resolved?: string;

  @IsOptional()
  @IsString()
  search?: string;
}

export class ResolveErrorLogDto {
  @IsBoolean({ message: 'Resolved status must be a boolean (true or false).' })
  resolved!: boolean;
}
