# 随心

手机和电脑实时同步的待办清单。Next.js 网站，部署在 Vercel；登录和数据用 Supabase。

需求和决定见 [spec（#1）](https://github.com/Eriq7/suixin/issues/1)。

## 本地运行

```bash
npm install
npm run dev        # http://localhost:3000，连的是线上的 Supabase
npm run typecheck
npm run build
```

## 云端

- **Supabase**：项目 `suixin`（ref `cegdmxyqryajpkqpoblo`，ca-central-1），在 Eric 的第二个 Supabase 号上。CLI 先跑 `export SUPABASE_ACCESS_TOKEN="$(security find-generic-password -s supabase-eric0921li-token -w)"`（token 7 天过期）。数据库密码在钥匙串 `supabase-suixin-db`。
- **登录设置和邮件模板**：改 `supabase/config.toml` 和 `supabase/templates/`，再用 `supabase config push` 推。它不会先问，直接推整份。
- **发信**：Brevo，SMTP key 名叫 `suixin`，填在 Supabase 后台。`config.toml` 里不要写 `[auth.email.smtp]`，不然会盖掉后台填好的。
- **Vercel**：push 到 `main` 自动部署，不需要环境变量。

## 收不到验证码

1. 翻垃圾邮件。
2. 看 Brevo 的 SMTP key `suixin` 是不是失效了：连续 90 天没发过信就会自动失效，要重新生成、再填进 Supabase。
3. 同一个邮箱 60 秒内只发一封，整个项目每小时最多 30 封。
