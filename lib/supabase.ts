import { createClient } from "@supabase/supabase-js";

// 这两个值本来就是公开的（会跟着网页发到每个浏览器），数据安全靠数据库里的 RLS。
// service_role / secret key 绝不能出现在这个仓库里。
const SUPABASE_URL = "https://cegdmxyqryajpkqpoblo.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_yawuyZxHekgA1WakKr2b7A_AhnkfQ9e";

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  // 注册和重设密码都用验证码，不用邮件链接，所以不从网址里读登录信息。
  auth: { detectSessionInUrl: false },
});
