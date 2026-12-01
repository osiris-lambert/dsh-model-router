# 模型路由

新增一个 provider `auto-router`（显示名 **Auto router**），只有一个模型 **Auto**。Session 通过该模型发出的每条请求，都会被自动转发到你为对应任务类型配置的模型上，这样写代码、做方案设计和日常对话就可以分别使用不同的模型。

```
消息 ──► 关键词匹配 ──► 分类器模型 ──► 默认路由 ──► provider/model
```

## 安装

在 DSH Desktop 的插件页面安装 `@osiris-lambert/dsh-model-router`，也可以添加本仓库作为 Git 来源或本地目录。

## 配置

首次安装时模型留空。为默认路由选择模型并保存后，模型选择器才会显示 Auto；其他未配置的路由会被跳过。

安装后，在 DSH Desktop 的 **Settings → Model router** 页面配置路由规则、默认路由和可选的分类器。修改后无需重启即可生效。

也可以手动在 profile 的 `cordis.patch.yml` 中添加或覆盖 `model-router` 条目：

```yaml
- id: model-router
  name: '@osiris-lambert/dsh-model-router'
  config:
    defaultRoute: chat
    classifier:
      provider: your-fast-provider      # 可选，留空则只使用关键词路由
      model: your-fast-model
    routes:
      - id: coding
        label: 写代码、调试或重构
        provider: your-coding-provider
        model: your-coding-model
        keywords: [code, bug, debug, refactor, test, 代码, 调试]
      - id: chat
        label: 日常对话和快速问答
        provider: your-chat-provider
        model: your-chat-model
```

`provider` 和 `model` 必须与 profile 中已注册的 id 一致（即模型选择器中显示的 id）。路由不能指向 `auto-router` 自身。

## 路由判断流程

1. 读取最近一条**真实用户消息**；注入通知、提醒和工具输出不参与判断。
2. 按路由顺序检测**关键词**，第一条匹配即胜出，无额外开销。
3. 若均未命中，向可选的**分类器模型**发送一条短请求，取返回结果中最先出现的有效路由 id。
4. 若未配置分类器，或分类器失败，由**默认路由**处理。

每条消息的路由决定会在当前 Session 内缓存，同一消息后续的工具调用步骤不会再次分类。每次路由决定都会记录日志：`model-router: <route> → <provider>/<model>`。

## 配置字段

| 字段 | 默认值 | 说明 |
|---|---|---|
| `defaultRoute` | 第一条路由 | 无匹配时使用的路由 id |
| `classifier.provider` | — | 分类器所用 provider（留空则禁用分类器） |
| `classifier.model` | — | 分类器所用模型 |
| `classifierMaxChars` | 4000 | 发送给分类器的用户消息字符上限 |
| `contextWindow` | 131072 | 目标上下文窗口无法解析时的回退值 |
| `providerName` | `Auto router` | 模型选择器中的 provider 显示名 |
| `modelName` | `Auto` | 模型选择器中的模型显示名 |

每条路由支持的字段：

| 字段 | 说明 |
|---|---|
| `id` | 唯一路由标识符 |
| `label` | 传给分类器的任务描述 |
| `provider` | 已注册的 LLM provider id |
| `model` | 该 provider 下的模型 id |
| `keywords` | 逗号分隔的关键词，任意一个命中即路由至此 |

## 审计

打开 **设置 → 模型路由 → 路由审计**。点击刷新可查看当前宿主进程最近 200 次路由请求，包括会话 ID、分类结果、最终目标以及分类器和目标模型的错误码。勾选「仅看错误」后，表格和 JSONL 下载均只包含错误记录。审计记录不含消息正文或供应商原始错误正文。

## 使用说明

- Session 日志和用量表记录的是代理路由 `auto-router/auto`，具体模型只出现在上述日志行中。
- 在无关键词命中时，分类器会为每条新消息额外发出一次短请求。若在意响应延迟，可不配置 `classifier`，仅使用关键词路由。
- 当前向模型选择器注册的上下文窗口大小，取所有目标路由中最小的值，以避免请求溢出小窗口模型。

## 要求

- DSH Desktop ≥ 0.2.2-alpha.2
- Profile 中已配置至少一个 LLM provider

## 许可证

MIT
