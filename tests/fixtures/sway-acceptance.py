"""Run the native or generic Wayland provider on a disposable headless Sway."""
import argparse

from acceptance import isolated

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('directory', help='empty directory for the verdict and logs')
parser.add_argument('--compositor', choices=('sway', 'generic'), default='sway')
args = parser.parse_args()

with isolated(args.directory) as session:
    # The sole borderless client fills the scale-1 output. Its button coordinates
    # are therefore also output pixels when the generic provider lacks geometry.
    generic = args.compositor == 'generic'
    env = session.sway(borderless=generic)
    if generic:
        env.pop('SWAYSOCK')
    session.run(env, args.compositor, {'compositor': 'generic'} if generic else {})
