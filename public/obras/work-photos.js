/* Fotos das obras: arquivos privados no Supabase Storage, separados dos dados do registro. */
const WORK_PHOTO_BUCKET = 'work-photos';
const WORK_PHOTO_MAX_BYTES = 1024 * 1024;
const WORK_PHOTO_MAX_INPUT_BYTES = 25 * 1024 * 1024;
const WORK_PHOTO_MAX_DIMENSION = 1800;

function workPhotoContext(projectId, recordId) {
  const project = visible().find((item) => item.id === projectId);
  const record = project?.records.find((item) => item.id === recordId);
  return project && record ? { project, record } : null;
}

function openWorkPhotos(projectId, recordId) {
  const ctx = workPhotoContext(projectId, recordId);
  if (!ctx || !window.sb?.storage) return notify('As fotos da obra estão disponíveis quando o portal está conectado ao Supabase.');
  const mayUpload = canEdit(ctx.project);
  modal(
    'Fotos da obra',
    `<div class="work-photos" data-work-photos="${esc(projectId)}-${esc(recordId)}">
      <p class="subtitle">${esc(ctx.record.nome || 'Obra')} · fotos armazenadas separadamente dos dados da obra.</p>
      ${mayUpload ? `<label class="work-photos-upload"><span>${icon('upload')} Adicionar fotos</span><input id="workPhotosInput" type="file" accept="image/jpeg,image/png,image/webp" multiple onchange="uploadWorkPhotos('${esc(projectId)}','${esc(recordId)}',this.files)"><small>JPG, PNG ou WebP. As imagens são convertidas para WebP e reduzidas para até 1 MB cada.</small></label>` : '<p class="work-photos-readonly">Você pode visualizar as fotos. Seu perfil não permite enviar ou excluir arquivos desta obra.</p>'}
      <p id="workPhotosStatus" class="work-photos-status" role="status">Carregando fotos…</p>
      <div id="workPhotosGallery" class="work-photos-gallery" aria-live="polite"></div>
    </div>`,
    btn('Fechar', 'closeModal()', 'close')
  );
  loadWorkPhotos(projectId, recordId);
}

async function loadWorkPhotos(projectId, recordId) {
  const ctx = workPhotoContext(projectId, recordId);
  const gallery = document.getElementById('workPhotosGallery');
  const status = document.getElementById('workPhotosStatus');
  if (!ctx || !gallery || !window.sb?.storage) return;
  const folder = `${projectId}/${recordId}`;
  try {
    const files = [];
    for (let offset = 0; ; offset += 100) {
      const { data, error } = await window.sb.storage.from(WORK_PHOTO_BUCKET).list(folder, {
        limit: 100,
        offset,
        sortBy: { column: 'created_at', order: 'desc' },
      });
      if (error) throw error;
      files.push(...(data || []).filter((file) => file.id && /^[a-f0-9-]+\.webp$/i.test(file.name)));
      if (!data || data.length < 100) break;
    }
    const photos = await Promise.all(files.map(async (file) => {
      const path = `${folder}/${file.name}`;
      const signed = await window.sb.storage.from(WORK_PHOTO_BUCKET).createSignedUrl(path, 3600);
      return signed.error ? null : { name: file.name, url: signed.data.signedUrl };
    }));
    const available = photos.filter(Boolean);
    if (!document.getElementById('workPhotosGallery')) return;
    if (status) status.textContent = available.length ? `${available.length} foto(s) da obra` : 'Ainda não há fotos cadastradas.';
    gallery.innerHTML = available.map((photo) => `<figure class="work-photo-card"><a href="${esc(photo.url)}" target="_blank" rel="noopener noreferrer" aria-label="Abrir foto em tamanho maior"><img src="${esc(photo.url)}" alt="Foto da obra" loading="lazy"></a>${canEdit(ctx.project) ? `<button type="button" class="work-photo-delete" onclick="deleteWorkPhoto('${esc(projectId)}','${esc(recordId)}','${esc(photo.name)}')">${icon('trash')} Excluir</button>` : ''}</figure>`).join('');
  } catch (error) {
    if (status) status.textContent = 'Não foi possível carregar as fotos. Confira se a migração do Storage foi aplicada e tente novamente.';
    console.error('Falha ao carregar fotos da obra:', error);
  }
}

function resizeWorkPhoto(file) {
  if (!('createImageBitmap' in window)) return Promise.reject(new Error('Este navegador não permite otimizar a imagem.'));
  return createImageBitmap(file).then(async (bitmap) => {
    try {
      let scale = Math.min(1, WORK_PHOTO_MAX_DIMENSION / Math.max(bitmap.width, bitmap.height));
      let quality = 0.82;
      for (let attempt = 0; attempt < 8; attempt++) {
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const context = canvas.getContext('2d', { alpha: false });
        if (!context) throw new Error('Não foi possível preparar a imagem.');
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
        if (!blob) throw new Error('Não foi possível converter a imagem para WebP.');
        if (blob.size <= WORK_PHOTO_MAX_BYTES) return blob;
        if (quality > 0.58) quality -= 0.08;
        else scale *= 0.82;
      }
      throw new Error('A imagem continua acima de 1 MB após a otimização.');
    } finally {
      bitmap.close?.();
    }
  });
}

async function uploadWorkPhotos(projectId, recordId, fileList) {
  const ctx = workPhotoContext(projectId, recordId);
  const input = document.getElementById('workPhotosInput');
  const status = document.getElementById('workPhotosStatus');
  const files = Array.from(fileList || []);
  if (!ctx || !canEdit(ctx.project) || !files.length) return;
  if (input) input.disabled = true;
  if (status) status.textContent = `Preparando ${files.length} imagem(ns)…`;
  let uploaded = 0;
  const failures = [];
  for (const [index, file] of files.entries()) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      failures.push(`${file.name}: use JPG, PNG ou WebP.`);
      continue;
    }
    if (file.size > WORK_PHOTO_MAX_INPUT_BYTES) {
      failures.push(`${file.name}: o arquivo original excede 25 MB.`);
      continue;
    }
    if (status) status.textContent = `Otimizando e enviando ${index + 1} de ${files.length}…`;
    try {
      const optimized = await resizeWorkPhoto(file);
      const name = `${crypto.randomUUID()}.webp`;
      const path = `${projectId}/${recordId}/${name}`;
      const { error } = await window.sb.storage.from(WORK_PHOTO_BUCKET).upload(path, optimized, {
        cacheControl: '3600',
        contentType: 'image/webp',
        upsert: false,
      });
      if (error) throw error;
      uploaded++;
    } catch (error) {
      failures.push(`${file.name}: ${error.message || 'falha no envio.'}`);
    }
  }
  if (input) {
    input.disabled = false;
    input.value = '';
  }
  if (uploaded) notify(`${uploaded} foto(s) adicionada(s) à obra.`);
  if (failures.length) notify(failures.slice(0, 3).join(' · '), 'error');
  await loadWorkPhotos(projectId, recordId);
}

async function deleteWorkPhoto(projectId, recordId, name) {
  const ctx = workPhotoContext(projectId, recordId);
  if (!ctx || !canEdit(ctx.project) || !/^[a-f0-9-]+\.webp$/i.test(name || '')) return;
  if (!window.confirm('Excluir esta foto da obra?')) return;
  const { error } = await window.sb.storage.from(WORK_PHOTO_BUCKET).remove([`${projectId}/${recordId}/${name}`]);
  if (error) return notify(`Não foi possível excluir a foto: ${error.message}`, 'error');
  notify('Foto excluída.');
  await loadWorkPhotos(projectId, recordId);
}

window.openWorkPhotos = openWorkPhotos;
window.uploadWorkPhotos = uploadWorkPhotos;
window.deleteWorkPhoto = deleteWorkPhoto;
