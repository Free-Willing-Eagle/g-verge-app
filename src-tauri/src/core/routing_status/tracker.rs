use std::time::{Duration, Instant};

// Seven checks at 3 s: covers a core restart, a network switch and the tunnel being created at launch.
pub const PROBLEM_AFTER: Duration = Duration::from_secs(20);
// One automatic retry a minute, three per outage: rides out a core restart without looping on a real fault.
const RECOVERY_INTERVAL: Duration = Duration::from_secs(60);
const RECOVERY_ATTEMPTS: u8 = 3;
// After the last retry had its minute, only a click helps.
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
    attempts: u8,
    last_attempt: Option<Instant>,
}

impl Tracker {
    /// A failed check is not an outage: it is reported only after it lasts.
    pub fn observe(&mut self, now: Instant, requested: bool, working: bool, service_usable: bool) -> RoutingState {
        if !requested {
            *self = Self::default();
            return RoutingState::Off;
        }
        if self.last_check.is_none_or(|last| now.duration_since(last) > CHECK_GAP) {
            self.new_outage();
        }
        self.last_check = Some(now);
        if working {
            self.new_outage();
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

    /// The attempt number when the state `observe` just returned calls for a retry now. A missing service is
    /// already `Failed`: installing it asks for a password, so only a click may start that.
    pub fn take_recovery(&mut self, now: Instant, state: RoutingState) -> Option<u8> {
        if state != RoutingState::Problem || self.attempts >= RECOVERY_ATTEMPTS {
            return None;
        }
        if self
            .last_attempt
            .is_some_and(|last| now.duration_since(last) < RECOVERY_INTERVAL)
        {
            return None;
        }
        self.attempts += 1;
        self.last_attempt = Some(now);
        Some(self.attempts)
    }

    const fn new_outage(&mut self) {
        self.failing_since = None;
        self.attempts = 0;
        self.last_attempt = None;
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

    #[test]
    fn retries_three_times_a_minute_apart_and_again_after_recovery() {
        let start = Instant::now();
        let mut tracker = Tracker::default();
        let mut step = |at: u64, requested: bool, working: bool| {
            let now = start + Duration::from_secs(at);
            let state = tracker.observe(now, requested, working, true);
            tracker.take_recovery(now, state).map(|_| at)
        };
        let retries: Vec<_> = (0..=80).filter_map(|i| step(i * 3, true, false)).collect();
        assert_eq!(retries, [21, 81, 141]);
        assert_eq!(step(243, true, true), None);
        let again: Vec<_> = (82..=89).filter_map(|i| step(i * 3, true, false)).collect();
        assert_eq!(again, [267]);
        assert_eq!(step(270, false, false), None);
    }
}
