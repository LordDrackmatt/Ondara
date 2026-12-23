import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { PLAYLIST_COVER_THEMES } from '../data/catalog';
import { CoverVariant, Playlist } from '../types/music';
import { CoverArt } from './CoverArt';

interface PlaylistModalProps {
  open: boolean;
  editingPlaylist?: Playlist | null;
  onClose: () => void;
  onSave: (data: {
    id?: string;
    name: string;
    description: string;
    coverVariant: CoverVariant;
    coverAccent: string;
    coverSecondary: string;
  }) => void;
}

export function PlaylistModal({
  open,
  editingPlaylist,
  onClose,
  onSave,
}: PlaylistModalProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [themeId, setThemeId] = useState<string>(PLAYLIST_COVER_THEMES[0].id);

  useEffect(() => {
    if (!open) return;
    if (editingPlaylist) {
      setName(editingPlaylist.name);
      setDescription(editingPlaylist.description);
      const match = PLAYLIST_COVER_THEMES.find(
        (t) => t.id === editingPlaylist.coverVariant
      );
      setThemeId(match?.id ?? PLAYLIST_COVER_THEMES[0].id);
    } else {
      setName('');
      setDescription('');
      setThemeId(PLAYLIST_COVER_THEMES[0].id);
    }
  }, [open, editingPlaylist]);

  if (!open) return null;

  const selectedTheme =
    PLAYLIST_COVER_THEMES.find((t) => t.id === themeId) ?? PLAYLIST_COVER_THEMES[0];

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim() || 'Mi lista personalizada';
    onSave({
      id: editingPlaylist?.id,
      name: cleanName,
      description: description.trim() || 'Lista personalizada sin anuncios.',
      coverVariant: selectedTheme.id as CoverVariant,
      coverAccent: selectedTheme.accent,
      coverSecondary: selectedTheme.secondary,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-black/75 backdrop-blur-xs"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="playlist-modal-title"
        className="relative z-10 w-full max-w-[480px] rounded-xl bg-[#242424] border border-white/10 shadow-2xl p-6"
      >
        <div className="flex items-center justify-between mb-5">
          <h2
            id="playlist-modal-title"
            className="font-display text-xl font-bold text-white"
          >
            {editingPlaylist ? 'Editar lista' : 'Crear lista personalizada'}
          </h2>
          <button
            onClick={onClose}
            aria-label="Cerrar"
            className="p-1.5 rounded-full text-[#b3b3b3] hover:text-white hover:bg-white/10"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="flex flex-col sm:flex-row gap-4 items-center sm:items-start">
            <CoverArt
              alt={name || 'Nueva lista'}
              variant={selectedTheme.id as CoverVariant}
              accent={selectedTheme.accent}
              secondary={selectedTheme.secondary}
              monogram={(name || 'ML').slice(0, 2).toUpperCase()}
              className="w-32 h-32 shrink-0 rounded-md shadow-xl"
            />
            <div className="flex-1 w-full space-y-3">
              <div>
                <label
                  htmlFor="pl-name"
                  className="block text-xs font-medium text-[#b3b3b3] mb-1.5"
                >
                  Nombre
                </label>
                <input
                  id="pl-name"
                  type="text"
                  maxLength={60}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ej. Entrenamiento nocturno"
                  autoFocus
                  className="w-full px-3 py-2 rounded-md bg-[#333333] border border-white/10 text-sm text-white placeholder:text-[#8c8c8c] focus:border-[#1DB954] outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="pl-desc"
                  className="block text-xs font-medium text-[#b3b3b3] mb-1.5"
                >
                  Descripción
                </label>
                <textarea
                  id="pl-desc"
                  rows={3}
                  maxLength={160}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Añade una descripción opcional"
                  className="w-full px-3 py-2 rounded-md bg-[#333333] border border-white/10 text-sm text-white placeholder:text-[#8c8c8c] focus:border-[#1DB954] outline-none resize-none"
                />
              </div>
            </div>
          </div>

          <div>
            <p className="text-xs font-medium text-[#b3b3b3] mb-2">
              Color de portada
            </p>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {PLAYLIST_COVER_THEMES.map((theme) => (
                <button
                  type="button"
                  key={theme.id}
                  onClick={() => setThemeId(theme.id)}
                  className={`flex flex-col items-center gap-1.5 p-2 rounded-lg transition-colors ${
                    themeId === theme.id
                      ? 'bg-white/15 ring-1 ring-[#1DB954]'
                      : 'hover:bg-white/5'
                  }`}
                >
                  <span
                    className="w-7 h-7 rounded-full"
                    style={{
                      background: `linear-gradient(135deg, ${theme.accent}, ${theme.secondary})`,
                    }}
                  />
                  <span className="text-[11px] text-[#d4d4d4]">{theme.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2 rounded-full text-sm font-semibold text-[#d4d4d4] hover:text-white transition-colors"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="px-6 py-2 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black text-sm font-bold transition-colors"
            >
              {editingPlaylist ? 'Guardar cambios' : 'Crear lista'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
