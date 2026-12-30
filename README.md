# Nexus 多维观测（monitor 主题）

基于 `monitor` 主题开发规范设计的纯静态单页公开状态页主题。

## 特性

- **三种视图切换**：卡片总览（`cards`）、对比表格（`table`）、分栏观测（`split`）
- **三种节点地图样式（后台可切换）**：
  - 平面矢量地图（`flat`，默认）：静止平铺、全球节点一眼全览
  - 点阵世界地图（`dot`）：极简科技感点阵大陆
  - 3D 旋转地球（`globe`）：支持拖拽旋转与东亚初始视角
- **浅色 / 深色主题 + 4 套强调色**：锌灰 / 晴蓝 / 翠绿 / 琥珀
- **移动端深度适配**：
  - 节点详情弹窗（桌面居中弹窗 / 手机底部抽屉），全局隐藏丑陋滚动条
  - 图表与服务可用性条均支持鼠标悬停与手机手指拖动查看，顶部内联读数避免遮挡
  - 手机端顶部国家/地区标签栏横向滚动联动地图
- **延迟与丢包可视化**：Ping 折线图内嵌直角丢包色带（对齐 `stats.uske.cn` 样式），各线路丢包以对应线路颜色竖条叠加显示；支持 `削峰平滑` 开关（作用于全部监控图表）
- **自定义下拉组件**：全局替换原生 `<select>`
- **完整协议兼容**：
  - `GET /api/ws?gzip` 二进制压缩帧（`DecompressionStream` 顺序解压）与旧版文本帧兼容
  - 断线 / 503 自动回退 5s 轮询 `GET /api/nodes`
  - `visibilitychange` 前后台切换暂停与恢复
  - `GET /api/nodes/{id}/metrics` 按 `/api/me` 的 `history_days` 动态生成时间窗口
  - 支持 `traffic_base`（1000 / 1024）、`expires_in`、`last_seen_ago`、`group`、`public_remark`、`currency` / `billing_cycle`、管理员字段
  - 面板主题设置：`GET /api/themes/nexus/config`（支持 `default_view`、`default_accent`、`columns`、`map_style`、`show_summary`、`show_price`、`show_remark`、`notice`）

## 路由

- `/`：公开状态页首页
- `/node/{id}`：节点详情页（若前置反代/WAF 有路径白名单，请放行 `/node/`）

## 安装

前往本仓库 **Releases** 下载 `theme.tar.gz`，上传到后台「主题」页即可安装并切换。

## 本地开发

```bash
npm install
MONITOR_HUB=https://stats.uske.cn npm run dev
```

## 构建与打包

```bash
npm run build
tar -czf theme.tar.gz dist theme.json preview.png
gzip -t theme.tar.gz
```
