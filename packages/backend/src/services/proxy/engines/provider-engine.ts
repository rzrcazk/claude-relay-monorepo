/**
 * 第三方供应商代理引擎
 * 直接使用转换器的 processRequest 方法，大幅简化架构
 */

import type { MessageCreateParamsBase } from '@anthropic-ai/sdk/resources/messages'
import { ProviderResolver } from './provider-resolver'
import { ResponseWrapper } from './response-wrapper'
import { MinimaxEngine } from './minimax-engine'
import { RequestLogRepository } from '../../../repositories'
import type { RequestLog } from '../../../../../../shared/types/admin/request-logs'

export class ProviderEngine {
  private providerResolver: ProviderResolver
  private requestLogRepo: RequestLogRepository

  constructor(kv: any) {  // 使用 any 避免 KVNamespace 类型错误
    this.providerResolver = new ProviderResolver(kv)
    this.requestLogRepo = new RequestLogRepository(kv)
  }

  /**
   * 处理请求 - 使用完整的 ProviderResolver
   */
  async processRequest(request: MessageCreateParamsBase): Promise<Response> {
    const startTime = Date.now()

    // 1. 使用 ProviderResolver 解析完整的供应商配置和日志上下文
    const { resolution, logContext } = await this.providerResolver.resolve(request)
    const { provider, selectedModel, apiKey, transformer } = resolution

    try {
      // 2. Anthropic 兼容供应商使用 MinimaxEngine
      if (provider.type === 'anthropic') {
        const minimaxEngine = new MinimaxEngine(apiKey.key, provider.baseUrl)
        const result = await minimaxEngine.processRequest(request, selectedModel)
        const response = ResponseWrapper.wrap(result)

        // 记录成功日志
        await this.recordLog(logContext, 'success', undefined, Date.now() - startTime)

        return response
      }

      // 3. 其他供应商使用转换器
      if (transformer.initializeClient && apiKey) {
        const options = {
          // 所有供应商都使用 baseUrl
          baseUrl: provider.baseUrl
        }
        transformer.initializeClient(apiKey.key, options)
      }

      // 4. 直接调用转换器的 processRequest 方法
      const result = await transformer.processRequest(request, selectedModel)

      // 5. 使用响应包装器包装结果
      const response = ResponseWrapper.wrap(result)

      // 记录成功日志
      await this.recordLog(logContext, 'success', undefined, Date.now() - startTime)

      return response
    } catch (error) {
      // 记录错误日志
      const errorMessage = error instanceof Error ? error.message : 'Unknown error'
      await this.recordLog(logContext, 'error', errorMessage, Date.now() - startTime)

      throw error
    }
  }

  /**
   * 记录请求日志
   */
  private async recordLog(
    context: {
      requestedModel: string
      selectedProviderId: string
      selectedProviderName: string
      selectedModel: string
      routeReason: string
      routeRule: 'default' | 'longContext' | 'background' | 'think' | 'webSearch'
    },
    status: 'success' | 'error',
    errorMessage?: string,
    duration?: number
  ): Promise<void> {
    const log: RequestLog = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      requestedModel: context.requestedModel,
      selectedProviderId: context.selectedProviderId,
      selectedProviderName: context.selectedProviderName,
      selectedModel: context.selectedModel,
      routeReason: context.routeReason,
      routeRule: context.routeRule,
      status,
      errorMessage,
      duration: duration || 0
    }

    await this.requestLogRepo.addLog(log)
  }

}