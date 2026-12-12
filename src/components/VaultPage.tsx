import {motion} from 'motion/react';
import {Lock, Sparkles} from 'lucide-react';
import type {PublicGameListing} from '../../shared/types.ts';
import {GameCard} from './GameCard.tsx';

interface VaultPageProps {
  games: PublicGameListing[];
  onSelectGame: (gameId: string) => void;
}

export function VaultPage({games, onSelectGame}: VaultPageProps) {
  const vaultGames = games.filter((g) => g.vaultExclusive || g.status === 'upcoming');

  return (
    <motion.div
      initial={{opacity: 0, y: 8}}
      animate={{opacity: 1, y: 0}}
      transition={{duration: 0.3, ease: [0.22, 1, 0.36, 1]}}
      className="space-y-9"
    >
      <section className="obsidian-surface rounded-3xl border border-amber-400/30 p-6 sm:p-10 lg:p-12">
        <div className="max-w-2xl">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Adventure Forge Collector Series</span>
          </div>
          <h1 className="mt-2 font-display text-3xl sm:text-5xl font-extrabold tracking-tight text-white [text-wrap:balance]">
            Exclusive Vault
          </h1>
          <p className="mt-4 text-sm sm:text-base text-zinc-300 leading-relaxed">
            Limited editions, upcoming release previews, and collector download packages managed by Adventure Forge. Vault entitlements unlock verified downloads after Payhip checkout verification.
          </p>
          <div className="mt-6 flex items-center gap-2 text-xs text-zinc-400">
            <Lock className="w-4 h-4 text-amber-300 shrink-0" />
            <span>Entitlement checks enforced server-side before issuing authorized download URLs.</span>
          </div>
        </div>
      </section>

      <section aria-labelledby="vault-listings">
        <h2 id="vault-listings" className="font-display text-2xl font-bold text-white mb-5">
          Vault &amp; Upcoming Editions
        </h2>
        {vaultGames.length === 0 ? (
          <div className="obsidian-surface rounded-3xl border border-white/[0.08] p-10 text-center">
            <p className="font-display text-lg font-semibold text-white">
              Exclusive Vault is empty
            </p>
            <p className="mt-2 text-sm text-zinc-400 max-w-md mx-auto">
              No Vault or Upcoming titles have been added yet. Mark any listing as Vault Exclusive inside Owner Studio.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {vaultGames.map((game) => (
              <GameCard key={game.id} game={game} onSelect={onSelectGame} />
            ))}
          </div>
        )}
      </section>
    </motion.div>
  );
}
