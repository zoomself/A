# A股数据采集

这是项目的第一步：把全部 A 股日 K 线采集到本地 MySQL。之后每次启动 `main.py`，都会刷新股票列表，并把缺失的最新交易日写入数据库；已经存在的历史日期会跳过。

## 数据说明

日 K 接口：

`https://stock.quicktiny.cn/api/tushare/merged-kline/{symbol}?days=100000&adjust=qfq`

`symbol` 形如 `sz300335`、`sh600519`、`bj920000`。返回字段含义：

| 字段 | 含义 |
| --- | --- |
| `date` | 交易日期，`YYYYMMDD` |
| `open` / `high` / `low` / `close` | 开高低收，前复权 |
| `pre_close` / `preClose` | 昨收 |
| `change` | 涨跌额 |
| `pct_chg` | 涨跌幅（%） |
| `volume` / `vol` | 成交量（手） |
| `amount` | 成交额（元） |
| `turnover_rate` / `turnoverRate` | 换手率（%） |
| `turnover_rate_f` / `turnoverRateF` | 自由流通换手率（%） |
| `volume_ratio` / `volumeRatio` | 量比 |
| `adjust` | 复权方式，当前为 `qfq` |

股票代码优先从上交所、深交所、北交所公开列表获取，失败时依次回退到东方财富行情列表、新浪财经列表和东方财富暗盘资金榜页面。

## 准备

1. 安装依赖：

```bash
py -m pip install -r requirements.txt
```

2. 按本机 MySQL 修改 `.env`。

3. 启动采集：

```bash
py main.py
```

常用参数：

```bash
py main.py --limit 5
py main.py --full
```

首次全量大约需要覆盖全部 A 股历史日 K，耗时取决于接口限流。中断后再次运行会从已入库股票继续做增量同步。

## 表结构

- `stocks`：股票代码、简称、市场
- `daily_kline`：日 K，主键 `(symbol, trade_date)`
- `sync_job`：每次启动的采集记录

## 前端

第一版前端在 `web/`，用 Next.js 展示已入库标的的日 K。

```bash
cd web
pnpm install
pnpm dev
```

浏览器打开 `http://localhost:3000`。搜索代码或名称即可切换标的。前端读取本机 MySQL 的 `a_share` 库，连接信息在 `web/.env.local`。
