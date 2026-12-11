use std::time::Duration;

use reqwest::Client;
use tokio::task::JoinSet;

use clash_verge_logging::{Type, logging};

mod chatgpt;
mod claude;
mod disney_plus;
mod gemini;
mod netflix;
mod prime_video;
mod probe;
mod spotify;
mod tiktok;
mod types;
mod utils;
mod youtube;

pub use types::UnlockItem;

// Enough to finish the full list in about a minute without flooding a slow VPN.
const MAX_CONCURRENT_CHECKS: usize = 6;
const CHECK_TIMEOUT: Duration = Duration::from_secs(25);

/// Region-aware checks kept from Clash Verge Rev; the rest only test that the site opens.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Special {
    ChatGpt,
    Claude,
    Gemini,
    YouTubePremium,
    Netflix,
    DisneyPlus,
    PrimeVideo,
    Spotify,
    TikTok,
}

impl Special {
    async fn check(self, client: &Client) -> UnlockItem {
        match self {
            Self::ChatGpt => chatgpt::check_chatgpt(client).await,
            Self::Claude => claude::check_claude(client).await,
            Self::Gemini => gemini::check_gemini(client).await,
            Self::YouTubePremium => youtube::check_youtube_premium(client).await,
            Self::Netflix => netflix::check_netflix(client).await,
            Self::DisneyPlus => disney_plus::check_disney_plus(client).await,
            Self::PrimeVideo => prime_video::check_prime_video(client).await,
            Self::Spotify => spotify::check_spotify(client).await,
            Self::TikTok => tiktok::check_tiktok(client).await,
        }
    }
}

struct Service {
    name: &'static str,
    group: &'static str,
    url: &'static str,
    special: Option<Special>,
}

const fn site(name: &'static str, group: &'static str, url: &'static str) -> Service {
    Service {
        name,
        group,
        url,
        special: None,
    }
}

const fn special(name: &'static str, group: &'static str, url: &'static str, check: Special) -> Service {
    Service {
        name,
        group,
        url,
        special: Some(check),
    }
}

// Group keys are translated on the Test page; the order here is the order on screen.
const SERVICES: &[Service] = &[
    special("ChatGPT", "ai", "https://chatgpt.com", Special::ChatGpt),
    special("Claude", "ai", "https://claude.ai", Special::Claude),
    special("Gemini", "ai", "https://gemini.google.com", Special::Gemini),
    site("Perplexity", "ai", "https://www.perplexity.ai"),
    site("Microsoft Copilot", "ai", "https://copilot.microsoft.com"),
    site("Grok", "ai", "https://grok.com"),
    site("DeepSeek", "ai_china", "https://chat.deepseek.com"),
    site("Qwen", "ai_china", "https://chat.qwen.ai"),
    site("Kimi", "ai_china", "https://www.kimi.com"),
    site("Doubao", "ai_china", "https://www.doubao.com"),
    site("ERNIE Bot", "ai_china", "https://yiyan.baidu.com"),
    site("YouTube", "social", "https://www.youtube.com"),
    site("Instagram", "social", "https://www.instagram.com"),
    site("Facebook", "social", "https://www.facebook.com"),
    site("WhatsApp", "social", "https://web.whatsapp.com"),
    site("Telegram", "social", "https://web.telegram.org"),
    site("X", "social", "https://x.com"),
    site("Discord", "social", "https://discord.com"),
    site("Reddit", "social", "https://www.reddit.com"),
    site("LinkedIn", "social", "https://www.linkedin.com"),
    special("TikTok", "social", "https://www.tiktok.com", Special::TikTok),
    site("WeChat", "china", "https://weixin.qq.com"),
    site("Weibo", "china", "https://weibo.com"),
    site("Douyin", "china", "https://www.douyin.com"),
    site("Xiaohongshu", "china", "https://www.xiaohongshu.com"),
    site("Bilibili", "china", "https://www.bilibili.com"),
    site("Baidu", "china", "https://www.baidu.com"),
    site("Taobao", "china", "https://www.taobao.com"),
    special(
        "YouTube Premium",
        "media",
        "https://www.youtube.com",
        Special::YouTubePremium,
    ),
    special("Netflix", "media", "https://www.netflix.com", Special::Netflix),
    special("Disney+", "media", "https://www.disneyplus.com", Special::DisneyPlus),
    special(
        "Prime Video",
        "media",
        "https://www.primevideo.com",
        Special::PrimeVideo,
    ),
    special("Spotify", "media", "https://open.spotify.com", Special::Spotify),
    site("Twitch", "media", "https://www.twitch.tv"),
    site("Google", "web", "https://www.google.com"),
    site("GitHub", "web", "https://github.com"),
    site("Apple", "web", "https://www.apple.com"),
    site("Steam", "web", "https://store.steampowered.com"),
    site("Wikipedia", "web", "https://www.wikipedia.org"),
    site("Яндекс", "russia", "https://ya.ru"),
    site("VK", "russia", "https://vk.com"),
    site("Госуслуги", "russia", "https://www.gosuslugi.ru"),
    site("Сбербанк", "russia", "https://www.sberbank.ru"),
];

impl Service {
    fn find(name: &str) -> Option<&'static Self> {
        SERVICES.iter().find(|service| service.name == name)
    }

    fn pending(&self) -> UnlockItem {
        let mut item = UnlockItem::pending(self.name);
        item.group = self.group.to_string();
        item
    }

    async fn check(&self, client: &Client) -> UnlockItem {
        let mut item = match probe::open_page(client, self.url).await {
            Err(blocked) => {
                let mut item = UnlockItem::checked(self.name, blocked.status, None);
                item.reason = Some(blocked.reason);
                item
            }
            Ok(()) => match self.special {
                None => UnlockItem::checked(self.name, "Yes", None),
                Some(special) => {
                    let mut item = special.check(client).await;
                    // The page opened, so a failed region check must not read as "unavailable".
                    if item.status.starts_with("Failed") {
                        item.status = "Yes".into();
                        item.reason = Some("region_unknown".into());
                    }
                    item
                }
            },
        };
        item.name = self.name.to_string();
        item.group = self.group.to_string();
        item
    }

    async fn check_with_timeout(&self, client: &Client) -> UnlockItem {
        tokio::time::timeout(CHECK_TIMEOUT, self.check(client))
            .await
            .unwrap_or_else(|_| {
                let mut item = UnlockItem::checked(self.name, "Failed", None);
                item.group = self.group.to_string();
                item.reason = Some("timeout".into());
                item
            })
    }
}

pub fn default_unlock_items() -> Vec<UnlockItem> {
    SERVICES.iter().map(Service::pending).collect()
}

pub async fn check_media_unlock<F>(client: &Client, on_complete: F) -> Vec<UnlockItem>
where
    F: Fn(&UnlockItem) + Send,
{
    let mut tasks = JoinSet::new();
    let mut checks = SERVICES.iter();
    let spawn = |tasks: &mut JoinSet<UnlockItem>, check: &'static Service| {
        let client = client.clone();
        tasks.spawn(async move { check.check_with_timeout(&client).await });
    };

    for check in checks.by_ref().take(MAX_CONCURRENT_CHECKS) {
        spawn(&mut tasks, check);
    }

    let mut results = Vec::new();
    while let Some(res) = tasks.join_next().await {
        match res {
            Ok(item) => {
                on_complete(&item);
                results.push(item);
            }
            Err(e) => logging!(error, Type::Network, "Service check task failed: {e}"),
        }

        if let Some(check) = checks.next() {
            spawn(&mut tasks, check);
        }
    }

    results
}

pub async fn check_media_unlock_item(client: &Client, name: &str) -> Result<UnlockItem, String> {
    let check = Service::find(name).ok_or_else(|| format!("Unknown service: {name}"))?;

    Ok(check.check_with_timeout(client).await)
}
