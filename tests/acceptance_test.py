"""Check the shared verdict without starting a display or a GTK application."""
import unittest

from fixtures.acceptance import accepted


class AcceptanceTests(unittest.TestCase):
    def test_requires_all_three_inputs(self):
        for provider in ('sway', 'generic', 'hyprland', 'x11'):
            with self.subTest(provider=provider):
                outcome = {'ok': True, 'provider': provider}
                final = {'text': '你好 sway', 'count': 3}
                self.assertTrue(accepted(provider, outcome, final))
                self.assertFalse(accepted(provider, outcome, dict(final, count=2)))
                self.assertFalse(accepted(provider, outcome, dict(final, count=4)))
                self.assertFalse(accepted(provider, outcome, dict(final, text='')))
                self.assertFalse(accepted(provider, dict(outcome, ok=False), final))
                self.assertFalse(accepted(provider, dict(outcome, provider='other'), final))
