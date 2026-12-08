use std::time::{Duration, Instant};

// Seven checks at 3 s: covers a core restart, a network switch and the tunnel being created at launch.
pub const PROBLEM_AFTER: Duration = Duration::from_secs(20);
// The window retries once a minute, three times per outage; after that only a click helps.
pub const FAILED_AFTER: Duration = Duration::from_secs(20 + 3 * 60);
// A longer pause between checks means checking was off or the computer slept, so the grace starts again.
const CHECK_GAP: Duration = Duration::from_secs(15);

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum RoutingState {
    Off,
    On,
    Checking,
    Problem,
    Failed,
}

#[derive(Default)]
pub struct Tracker {
    last_check: Option<Instant>,
    failing_since: Option<Instant>,
    confirmed: bool,
}

impl Tracker {
    /// A failed check is not an outage: it is reported only after it lasts.
    pub fn observe(&mut self, now: Instant, requested: bool, working: bool, service_usable: bool) -> RoutingState {
        if !requested {
            *self = Self::default();
            return RoutingState::Off;
        }
        if self.last_check.is_none_or(|last| now.duration_since(last) > CHECK_GAP) {
            self.failing_since = None;
        }
        self.last_check = Some(now);
        if working {
            self.failing_since = None;
            self.confirmed = true;
            return RoutingState::On;
        }
        let failing = now.duration_since(*self.failing_since.get_or_insert(now));
        if failing < PROBLEM_AFTER {
            return if self.confirmed {
                RoutingState::On
            } else {
                RoutingState::Checking
            };
        }
        self.confirmed = false;
        // Without the service nothing can bring the tunnel back until the user confirms the install.
        if !service_usable || failing >= FAILED_AFTER {
            RoutingState::Failed
        } else {
            RoutingState::Problem
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(steps: &[(u64, bool, bool, bool)]) -> Vec<RoutingState> {
        let start = Instant::now();
        let mut tracker = Tracker::default();
        steps
            .iter()
            .map(|&(at, requested, working, service)| {
                tracker.observe(start + Duration::from_secs(at), requested, working, service)
            })
            .collect()
    }

    #[test]
    fn short_outage_keeps_working_state() {
        use RoutingState::*;
        let checks: Vec<_> = (0..=8).map(|i| (i * 3, true, i == 0, true)).collect();
        assert_eq!(run(&checks), [On, On, On, On, On, On, On, On, Problem]);
    }

    #[test]
    fn outage_becomes_failed_after_retries_or_without_service() {
        use RoutingState::*;
        let checks: Vec<_> = (0..=70).map(|i| (i * 3, true, false, true)).collect();
        let states = run(&checks);
        assert_eq!(states[0], Checking);
        assert_eq!(states[7], Problem);
        assert_eq!(states[66], Problem);
        assert_eq!(states[67], Failed);
        assert_eq!(run(&[(0, true, false, false), (21, true, false, false)])[1], Checking);
        let without_service: Vec<_> = (0..=7).map(|i| (i * 3, true, false, false)).collect();
        assert_eq!(run(&without_service)[7], Failed);
    }
}
