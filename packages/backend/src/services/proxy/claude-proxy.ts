/**
 * Claude API 代理服务 - Engine 架构版本
 */

import type { MessageCreateParamsBase } from '@anthropic-ai/sdk/resources/messages'
import type { SelectedConfig } from './engines/types'
import { ClaudeEngine, ProviderEngine } from './engines'
import { RouteConfigRepository, RequestLogRepository } from '../../repositories'
import { ValidationError } from '../../utils/errors'
import { UsageStatsService } from '../admin/usage-stats'
import type { RequestLog } from '../../../../../shared/types/admin/request-logs'

export class ClaudeProxyService {
  private claudeEngine: ClaudeEngine
  private providerEngine: ProviderEngine
  private routeConfigRepo: RouteConfigRepository
  private usageStatsService: UsageStatsService
  private requestLogRepo: RequestLogRepository

  constructor(private kv: KVNamespace) {
    this.claudeEngine = new ClaudeEngine(kv)
    this.providerEngine = new ProviderEngine(kv)
    this.routeConfigRepo = new RouteConfigRepository(kv)
    this.usageStatsService = new UsageStatsService(kv)
    this.requestLogRepo = new RequestLogRepository(kv)
  }

  /**
   * 代理请求到适当的 API 端点
   */
  async proxyRequest(request: Request): Promise<Response> {
    const startTime = Date.now()
    const claudeRequest = await request.json() as MessageCreateParamsBase
    const model = claudeRequest.model || 'unknown'

    try {
      // 获取选择的配置
      const selectedConfig = await this.routeConfigRepo.getSelectedConfig()

      let response: Response
      let providerId: string
      let providerName: string
      let selectedModel: string
      let routeReason: string
      let routeRule: 'default' | 'longContext' | 'background' | 'think' | 'webSearch' = 'default'

      if (!selectedConfig) {
        // 默认使用 Claude 官方
        providerId = 'claude-official'
        providerName = 'Claude 官方'
        selectedModel = model
        routeReason = '默认配置'
        response = await this.claudeEngine.processRequest(claudeRequest)
      } else if (selectedConfig.type === 'claude') {
        providerId = 'claude-official'
        providerName = 'Claude 官方'
        selectedModel = model
        routeReason = '使用 Claude 官方配置'
        response = await this.claudeEngine.processRequest(claudeRequest)
      } else if (selectedConfig.type === 'route') {
        // 路由模式由 providerEngine 内部记录日志
        return await this.providerEngine.processRequest(claudeRequest)
      } else {
        throw new ValidationError(`Unknown configuration type: ${selectedConfig.type}`)
      }

      // 记录使用统计和请求日志（非流式请求）
      const latency = Date.now() - startTime
      if (!claudeRequest.stream) {
        await this.usageStatsService.recordRequest(
          providerId,
          model,
          0, // inputTokens - 需要从请求中估算
          0, // outputTokens - 需要从响应中获取
          latency,
          false
        )

        // 记录请求日志
        const log: RequestLog = {
          id: crypto.randomUUID(),
          timestamp: new Date().toISOString(),
          requestedModel: model,
          selectedProviderId: providerId,
          selectedProviderName: providerName,
          selectedModel: selectedModel,
          routeReason: routeReason,
          routeRule: routeRule,
          status: 'success',
          duration: latency
        }
        await this.requestLogRepo.addLog(log)
      }

      return response
    } catch (error) {
      // 记录错误
      const latency = Date.now() - startTime
      const errorMessage = error instanceof Error ? error.message : 'Unknown error'

      await this.usageStatsService.recordRequest(
        'claude-official',
        model,
        0,
        0,
        latency,
        true
      )

      // 记录错误日志
      const log: RequestLog = {
        id: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        requestedModel: model,
        selectedProviderId: 'claude-official',
        selectedProviderName: 'Claude 官方',
        selectedModel: model,
        routeReason: '错误发生',
        routeRule: 'default',
        status: 'error',
        errorMessage,
        duration: latency
      }
      await this.requestLogRepo.addLog(log)

      throw error
    }
  }
}