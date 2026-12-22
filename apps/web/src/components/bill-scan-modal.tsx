'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import * as Dialog from '@radix-ui/react-dialog';
import {
  AlertCircle, ArrowRight, Camera, CheckCircle2, ChefHat, FlaskConical, ImagePlus, Loader2, PackagePlus, Plus, Sparkles, Trash2, Upload, X,
} from 'lucide-react';
import { api, ApiError, uid } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/cn';
import { errMsg, inr, num } from '@/lib/format';
import { Badge, Button, ErrorNote, Field, Input, Select, Textarea } from '@/components/ui';

interface Uom { id: string; code: string; name: string; kind: string; factorToBase: number }
interface InvCategory { id: string; name: string }
interface InvItem { id: string; sku: string; name: string; categoryId: string | null; baseUnitId: string; costPerBaseUnit: number; isActive: boolean; baseUnit?: Uom }
interface Location { id: string; outletId: string; name: string; code: string; type: string; isActive: boolean }
interface MenuCategory { id: string; name: string }
interface MenuItemLite { id: string; name: string; basePrice: number; isActive: boolean; category?: { id: string; name: string } | null; recipe?: { id: string } | null }
interface RecipeListRow { id: string; menuItemId: string; name: string; currentVersion?: { version: number; yieldQty: number; yieldUnit?: string | null } | null; menuItem?: { name: string; basePrice: number } }

interface AnalyzedBillItem {
  rawName: string;
  matchedInventoryItemId: string | null;
  matchedInventoryItemName: string | null;
  matchConfidence: number;
  quantity: number;
  unitId: string | null;
  unitCode: string;
  unitPrice: number;
  lineTotal: number;
  categoryGuess: string | null;
  notes: string | null;
  isNewSuggested: boolean;
}

interface AnalyzeResponse {
  imageUrl: string | null;
  fileName: string | null;
  isDemo: boolean;
  aiProvider: string;
  aiModel: string;
  vendorName: string | null;
  billNumber: string | null;
  billDate: string | null;
  currency: string;
  totalAmount: number | null;
  billType: 'STOCK_IN' | 'STOCK_OUT';
  suggestedRecipeName: string | null;
  suggestedMenuItemId: string | null;
  summary: string;
  items: AnalyzedBillItem[];
  warnings: string[];
}

interface ApplyResponse {
  referenceNo: string;
  mode: 'STOCK_IN' | 'STOCK_OUT';
  locationName: string;
  createdItems: { id: string; name: string; sku: string; baseUnitCode: string }[];
  updatedCosts: { id: string; name: string; oldCost: number; newCost: number }[];
  movements: { movementId: string; inventoryItemId: string; itemName: string; unitCode: string; quantityDelta: number; onHandAfter: number; movementType: string }[];
  recipe: { id: string; name: string; menuItemId: string; menuItemName: string; version: number; totalCost: number; costPerServing: number; ingredientCount: number; action: 'CREATED' | 'VERSION_CREATED' } | null;
}

interface DraftLine {
  key: string;
  rawName: string;
  matchConfidence: number;
  inventoryItemId: string;
  createNewItem: boolean;
  newItemName: string;
  newItemSku: string;
  newItemCategoryId: string;
  quantity: string;
  unitId: string;
  unitPrice: string;
  wastagePercent: string;
  includeInRecipe: boolean;
  updateInventory: boolean;
  notes: string;
}

export interface BillScanModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess?: (result: ApplyResponse) => void;
}

export function BillScanModal({ open, onClose, onSuccess }: BillScanModalProps) {
  const qc = useQueryClient();
  const { outletId, outlet, can } = useAuth();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [step, setStep] = useState<'capture' | 'review' | 'done'>('capture');
  const [dragActive, setDragActive] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [aiNotConfiguredInfo, setAiNotConfiguredInfo] = useState(false);

  // Extracted / review state
  const [idempotencyKey, setIdempotencyKey] = useState(() => uid());
  const [isDemo, setIsDemo] = useState(false);
  const [uploadedImageUrl, setUploadedImageUrl] = useState<string | null>(null);
  const [aiSummary, setAiSummary] = useState('');
  const [warnings, setWarnings] = useState<string[]>([]);
  const [vendorName, setVendorName] = useState('');
  const [billNumber, setBillNumber] = useState('');
  const [billDate, setBillDate] = useState('');
  const [stockMode, setStockMode] = useState<'STOCK_IN' | 'STOCK_OUT'>('STOCK_IN');
  const [locationId, setLocationId] = useState('');
  const [updateUnitCosts, setUpdateUnitCosts] = useState(true);
  const [lines, setLines] = useState<DraftLine[]>([]);

  // Recipe destination state
  const [recipeMode, setRecipeMode] = useState<'CREATE' | 'NEW_VERSION' | 'NONE'>('CREATE');
  const [menuTarget, setMenuTarget] = useState<'EXISTING' | 'NEW'>('EXISTING');
  const [menuItemId, setMenuItemId] = useState('');
  const [targetRecipeId, setTargetRecipeId] = useState('');
  const [newDishName, setNewDishName] = useState('');
  const [newDishCategoryId, setNewDishCategoryId] = useState('');
  const [newDishPrice, setNewDishPrice] = useState('250');
  const [newDishVeg, setNewDishVeg] = useState(true);
  const [recipeName, setRecipeName] = useState('');
  const [yieldQty, setYieldQty] = useState('1');
  const [yieldUnit, setYieldUnit] = useState('portion');
  const [instructions, setInstructions] = useState('');

  // Done state
  const [applyResult, setApplyResult] = useState<ApplyResponse | null>(null);

  const canRead = can('inventory:read');
  const statusQ = useQuery({
    queryKey: ['bill-scan-status'],
    queryFn: () => api.get<{ configured: boolean; provider: string; model: string; canApply: boolean }>('/inventory/bill-scan/status'),
    enabled: open && canRead,
  });
  const itemsQ = useQuery({
    queryKey: ['inv-items'],
    queryFn: () => api.get<InvItem[]>('/inventory/items'),
    enabled: open && canRead,
  });
  const uomsQ = useQuery({
    queryKey: ['inv-uoms'],
    queryFn: () => api.get<Uom[]>('/inventory/uoms'),
    enabled: open && canRead,
  });
  const catsQ = useQuery({
    queryKey: ['inv-cats'],
    queryFn: () => api.get<InvCategory[]>('/inventory/categories'),
    enabled: open && canRead,
  });
  const locsQ = useQuery({
    queryKey: ['inv-locations', outletId],
    queryFn: () => api.get<Location[]>(`/inventory/locations${outletId ? `?outletId=${outletId}` : ''}`),
    enabled: open && canRead && !!outletId,
  });
  const menuItemsQ = useQuery({
    queryKey: ['menu-items'],
    queryFn: () => api.get<MenuItemLite[]>('/menu/items'),
    enabled: open && canRead,
  });
  const menuCatsQ = useQuery({
    queryKey: ['menu-categories'],
    queryFn: () => api.get<MenuCategory[]>('/menu/categories'),
    enabled: open && canRead,
  });
  const recipesQ = useQuery({
    queryKey: ['recipes'],
    queryFn: () => api.get<RecipeListRow[]>('/recipes'),
    enabled: open && canRead,
  });

  const invItems = itemsQ.data ?? [];
  const uoms = uomsQ.data ?? [];
  const invCats = catsQ.data ?? [];
  const locations = (locsQ.data ?? []).filter((l) => l.isActive);
  const menuItems = (menuItemsQ.data ?? []).filter((m) => m.isActive);
  const menuCats = menuCatsQ.data ?? [];
  const recipes = recipesQ.data ?? [];
  const recipesByMenuId = useMemo(() => new Set(recipes.map((r) => r.menuItemId)), [recipes]);
  const unassignedMenuItems = useMemo(() => menuItems.filter((m) => !recipesByMenuId.has(m.id)), [menuItems, recipesByMenuId]);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    if (!open) {
      stopCamera();
      return;
    }
    if (!locationId && locations.length > 0) {
      const preferred = locations.find((l) => l.type === 'KITCHEN') ?? locations.find((l) => l.type === 'MAIN_STORE') ?? locations[0];
      setLocationId(preferred.id);
    }
    if (!newDishCategoryId && menuCats.length > 0) {
      setNewDishCategoryId(menuCats[0].id);
    }
  }, [open, locations, locationId, menuCats, newDishCategoryId]);

  useEffect(() => {
    return () => {
      stopCamera();
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const resetAll = () => {
    stopCamera();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(null);
    setPreviewUrl(null);
    setUploadedImageUrl(null);
    setStep('capture');
    setError(null);
    setAiNotConfiguredInfo(false);
    setIsDemo(false);
    setAiSummary('');
    setWarnings([]);
    setVendorName('');
    setBillNumber('');
    setBillDate('');
    setStockMode('STOCK_IN');
    setUpdateUnitCosts(true);
    setLines([]);
    setRecipeMode('CREATE');
    setMenuTarget('EXISTING');
    setMenuItemId('');
    setTargetRecipeId('');
    setNewDishName('');
    setRecipeName('');
    setYieldQty('1');
    setYieldUnit('portion');
    setInstructions('');
    setApplyResult(null);
    setIdempotencyKey(uid());
  };

  const handleClose = () => {
    stopCamera();
    onClose();
  };

  const pickFile = (file: File | null | undefined) => {
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) {
      setError(new Error('Please choose a JPG, PNG, WEBP, or GIF photo of the bill.'));
      return;
    }
    stopCamera();
    setError(null);
    setAiNotConfiguredInfo(false);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(file);
    setPreviewUrl(URL.createObjectURL(file));
  };

  const startLiveCamera = async () => {
    setError(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      cameraInputRef.current?.click();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      });
    } catch {
      // Fallback to native file/camera input cleanly
      cameraInputRef.current?.click();
    }
  };

  const captureSnapshot = () => {
    const video = videoRef.current;
    if (!video) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 960;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], `bill-${Date.now()}.jpg`, { type: 'image/jpeg' });
        pickFile(file);
      },
      'image/jpeg',
      0.9,
    );
  };

  const guessCategoryId = (guess: string | null): string => {
    if (!guess) return invCats[0]?.id ?? '';
    const g = guess.toLowerCase();
    const found = invCats.find((c) => c.name.toLowerCase().includes(g) || g.includes(c.name.toLowerCase().split(' ')[0]));
    return found?.id ?? invCats[0]?.id ?? '';
  };

  const hydrateFromAnalysis = (res: AnalyzeResponse) => {
    setIdempotencyKey(uid());
    setIsDemo(res.isDemo);
    setUploadedImageUrl(res.imageUrl);
    setAiSummary(res.summary);
    setWarnings(res.warnings ?? []);
    setVendorName(res.vendorName ?? '');
    setBillNumber(res.billNumber ?? '');
    setBillDate(res.billDate ?? new Date().toISOString().slice(0, 10));
    setStockMode(res.billType ?? 'STOCK_IN');

    const defaultUomId = uoms.find((u) => u.code === 'KG')?.id ?? uoms.find((u) => u.code === 'G')?.id ?? uoms[0]?.id ?? '';
    setLines(
      (res.items ?? []).map((it) => ({
        key: uid(),
        rawName: it.rawName,
        matchConfidence: it.matchConfidence,
        inventoryItemId: it.matchedInventoryItemId ?? '',
        createNewItem: !it.matchedInventoryItemId,
        newItemName: it.rawName,
        newItemSku: '',
        newItemCategoryId: guessCategoryId(it.categoryGuess),
        quantity: String(it.quantity ?? 1),
        unitId: it.unitId ?? defaultUomId,
        unitPrice: String(it.unitPrice ?? 0),
        wastagePercent: '0',
        includeInRecipe: true,
        updateInventory: true,
        notes: it.notes ?? '',
      })),
    );

    if (res.suggestedMenuItemId) {
      const hasExistingRecipe = recipes.find((r) => r.menuItemId === res.suggestedMenuItemId);
      if (hasExistingRecipe) {
        setRecipeMode('NEW_VERSION');
        setTargetRecipeId(hasExistingRecipe.id);
        setRecipeName(res.suggestedRecipeName || hasExistingRecipe.name);
      } else {
        setRecipeMode('CREATE');
        setMenuTarget('EXISTING');
        setMenuItemId(res.suggestedMenuItemId);
        setRecipeName(res.suggestedRecipeName || `${menuItems.find((m) => m.id === res.suggestedMenuItemId)?.name ?? 'New Dish'} — Recipe`);
      }
    } else if (unassignedMenuItems.length > 0) {
      setRecipeMode('CREATE');
      setMenuTarget('EXISTING');
      setMenuItemId(unassignedMenuItems[0].id);
      setRecipeName(res.suggestedRecipeName || `${unassignedMenuItems[0].name} — Standard Recipe`);
    } else {
      setRecipeMode('CREATE');
      setMenuTarget('NEW');
      const dish = res.suggestedRecipeName?.replace(/\s*[—-].*$/, '') || 'Chef Special Dish';
      setNewDishName(dish);
      setRecipeName(res.suggestedRecipeName || `${dish} — Standard Recipe`);
    }

    setStep('review');
  };

  const runAnalyze = async (useDemoFallback = false) => {
    setError(null);
    setAiNotConfiguredInfo(false);
    setAnalyzing(true);
    try {
      if (useDemoFallback && !selectedFile) {
        const res = await api.post<AnalyzeResponse>('/inventory/bill-scan/demo', {});
        hydrateFromAnalysis(res);
        return;
      }
      if (!selectedFile) {
        setError(new Error('Capture or select a bill photo first.'));
        return;
      }
      const fd = new FormData();
      fd.append('file', selectedFile);
      if (useDemoFallback) fd.append('useDemo', 'true');
      const res = await api.upload<AnalyzeResponse>('/inventory/bill-scan/analyze', fd);
      hydrateFromAnalysis(res);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'AI_NOT_CONFIGURED') {
        setAiNotConfiguredInfo(true);
        const maybeUrl = (e.details as { imageUrl?: string } | undefined)?.imageUrl;
        if (maybeUrl) setUploadedImageUrl(maybeUrl);
      }
      setError(e);
    } finally {
      setAnalyzing(false);
    }
  };

  const startManualBlank = () => {
    setIdempotencyKey(uid());
    setIsDemo(false);
    setAiSummary('Enter the products from your bill manually, then map them to inventory and a recipe.');
    setWarnings([]);
    setBillDate(new Date().toISOString().slice(0, 10));
    const defaultUomId = uoms.find((u) => u.code === 'KG')?.id ?? uoms[0]?.id ?? '';
    setLines([
      {
        key: uid(),
        rawName: '',
        matchConfidence: 1,
        inventoryItemId: '',
        createNewItem: false,
        newItemName: '',
        newItemSku: '',
        newItemCategoryId: invCats[0]?.id ?? '',
        quantity: '1',
        unitId: defaultUomId,
        unitPrice: '0',
        wastagePercent: '0',
        includeInRecipe: true,
        updateInventory: true,
        notes: '',
      },
    ]);
    setStep('review');
  };

  const addLine = () => {
    const defaultUomId = uoms.find((u) => u.code === 'KG')?.id ?? uoms[0]?.id ?? '';
    setLines((prev) => [
      ...prev,
      {
        key: uid(),
        rawName: '',
        matchConfidence: 1,
        inventoryItemId: '',
        createNewItem: false,
        newItemName: '',
        newItemSku: '',
        newItemCategoryId: invCats[0]?.id ?? '',
        quantity: '1',
        unitId: defaultUomId,
        unitPrice: '0',
        wastagePercent: '0',
        includeInRecipe: true,
        updateInventory: true,
        notes: '',
      },
    ]);
  };

  const updateLine = (key: string, patch: Partial<DraftLine>) => {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  };

  const removeLine = (key: string) => {
    setLines((prev) => prev.filter((l) => l.key !== key));
  };

  const computeBasePreview = (line: DraftLine): { text: string; mismatch: boolean; estCost: number } => {
    const qtyNum = Number(line.quantity) || 0;
    const priceNum = Number(line.unitPrice) || 0;
    const uom = uoms.find((u) => u.id === line.unitId);
    const inv = line.inventoryItemId ? invItems.find((i) => i.id === line.inventoryItemId) : null;
    if (!uom) return { text: '', mismatch: false, estCost: 0 };

    if (inv?.baseUnit) {
      if (inv.baseUnit.kind !== uom.kind) {
        return { text: `Mismatch: item uses ${inv.baseUnit.code}`, mismatch: true, estCost: 0 };
      }
      const baseQty = (qtyNum * Number(uom.factorToBase)) / Number(inv.baseUnit.factorToBase);
      const wasteFactor = 1 + (Number(line.wastagePercent) || 0) / 100;
      const lineCost = priceNum > 0 ? qtyNum * priceNum * wasteFactor : baseQty * Number(inv.costPerBaseUnit) * wasteFactor;
      return { text: `= ${num(baseQty, 2)} ${inv.baseUnit.code}`, mismatch: false, estCost: lineCost };
    }

    const baseQty = qtyNum * Number(uom.factorToBase);
    const wasteFactor = 1 + (Number(line.wastagePercent) || 0) / 100;
    return { text: `New (${uom.code})`, mismatch: false, estCost: qtyNum * priceNum * wasteFactor };
  };

  const totals = useMemo(() => {
    let billTotal = 0;
    let recipeCost = 0;
    let invCount = 0;
    let recipeCount = 0;
    for (const l of lines) {
      const q = Number(l.quantity) || 0;
      const p = Number(l.unitPrice) || 0;
      billTotal += q * p;
      if (l.updateInventory) invCount += 1;
      if (l.includeInRecipe) {
        recipeCount += 1;
        recipeCost += computeBasePreview(l).estCost;
      }
    }
    const y = Math.max(Number(yieldQty) || 1, 0.001);
    return { billTotal, recipeCost, costPerServing: recipeCost / y, invCount, recipeCount };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, yieldQty, uoms, invItems]);

  const submitApply = async () => {
    setError(null);
    if (!outletId || !locationId) {
      setError(new Error('Choose an outlet and stock location.'));
      return;
    }
    const activeLines = lines.filter((l) => l.updateInventory || l.includeInRecipe);
    if (activeLines.length === 0) {
      setError(new Error('Select at least one product line to update inventory or add to the recipe.'));
      return;
    }
    for (const l of activeLines) {
      const label = l.rawName || l.newItemName || 'Unnamed item';
      if (!(Number(l.quantity) > 0)) {
        setError(new Error(`Quantity must be greater than 0 for "${label}".`));
        return;
      }
      if (!l.unitId) {
        setError(new Error(`Select a unit for "${label}".`));
        return;
      }
      if (!l.inventoryItemId && !l.createNewItem) {
        setError(new Error(`Match "${label}" to an inventory item or select "Create new item".`));
        return;
      }
      if (computeBasePreview(l).mismatch) {
        setError(new Error(`Unit mismatch on "${label}". Pick a compatible unit (weight/volume/count).`));
        return;
      }
    }

    if (recipeMode === 'CREATE') {
      if (totals.recipeCount === 0) {
        setError(new Error('Check "Recipe" on at least one ingredient, or choose "Inventory only".'));
        return;
      }
      if (menuTarget === 'EXISTING' && !menuItemId) {
        setError(new Error('Choose an existing menu item or switch to "Create new dish".'));
        return;
      }
      if (menuTarget === 'NEW' && !newDishName.trim()) {
        setError(new Error('Enter a name for the new menu dish.'));
        return;
      }
    } else if (recipeMode === 'NEW_VERSION' && !targetRecipeId) {
      setError(new Error('Select the existing recipe to update with a new version.'));
      return;
    }

    setApplying(true);
    try {
      const payload = {
        outletId,
        locationId,
        mode: stockMode,
        imageUrl: uploadedImageUrl,
        vendorName: vendorName.trim() || null,
        billNumber: billNumber.trim() || null,
        billDate: billDate.trim() || null,
        updateUnitCosts: stockMode === 'STOCK_IN' && updateUnitCosts,
        idempotencyKey,
        recipe:
          recipeMode === 'NONE'
            ? { mode: 'NONE' }
            : recipeMode === 'CREATE'
              ? {
                  mode: 'CREATE',
                  menuItemId: menuTarget === 'EXISTING' ? menuItemId : null,
                  recipeId: null,
                  newMenuItem:
                    menuTarget === 'NEW'
                      ? {
                          name: newDishName.trim(),
                          categoryId: newDishCategoryId || null,
                          basePrice: Number(newDishPrice) || 0,
                          taxRate: 5,
                          isVeg: newDishVeg,
                        }
                      : null,
                  name: recipeName.trim() || (menuTarget === 'NEW' ? `${newDishName.trim()} — Recipe` : undefined),
                  yieldQty: Number(yieldQty) || 1,
                  yieldUnit: yieldUnit.trim() || 'portion',
                  instructions: instructions.trim() || null,
                }
              : {
                  mode: 'NEW_VERSION',
                  menuItemId: null,
                  recipeId: targetRecipeId,
                  name: recipeName.trim() || undefined,
                  yieldQty: Number(yieldQty) || 1,
                  yieldUnit: yieldUnit.trim() || 'portion',
                  instructions: instructions.trim() || null,
                },
        lines: activeLines.map((l) => ({
          rawName: (l.rawName || l.newItemName || 'Product').trim(),
          inventoryItemId: l.createNewItem ? null : l.inventoryItemId || null,
          createNewItem: l.createNewItem,
          newItemName: l.createNewItem ? (l.newItemName || l.rawName).trim() : null,
          newItemSku: l.createNewItem && l.newItemSku.trim() ? l.newItemSku.trim().toUpperCase() : null,
          newItemCategoryId: l.createNewItem ? l.newItemCategoryId || null : null,
          quantity: Number(l.quantity),
          unitId: l.unitId,
          unitPrice: Number(l.unitPrice) || 0,
          wastagePercent: Number(l.wastagePercent) || 0,
          includeInRecipe: l.includeInRecipe,
          updateInventory: l.updateInventory,
          notes: l.notes.trim() || null,
        })),
      };

      const res = await api.post<ApplyResponse>('/inventory/bill-scan/apply', payload);
      setApplyResult(res);
      setStep('done');
      toast.success(
        res.recipe
          ? `Inventory updated (${res.movements.length} movements) & recipe "${res.recipe.name}" v${res.recipe.version} saved`
          : `Inventory updated (${res.movements.length} movements posted)`,
      );
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['inv-stock'] }),
        qc.invalidateQueries({ queryKey: ['inv-items'] }),
        qc.invalidateQueries({ queryKey: ['inv-moves'] }),
        qc.invalidateQueries({ queryKey: ['recipes'] }),
        qc.invalidateQueries({ queryKey: ['recipe'] }),
        qc.invalidateQueries({ queryKey: ['menu-items'] }),
        qc.invalidateQueries({ queryKey: ['dashboard'] }),
      ]);
      onSuccess?.(res);
    } catch (e) {
      setError(e);
    } finally {
      setApplying(false);
    }
  };

  const aiConfigured = statusQ.data?.configured ?? false;

  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) handleClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-[1px]" />
        <Dialog.Content className="roms-fade-in fixed left-1/2 top-1/2 z-50 max-h-[94vh] w-[calc(100vw-1rem)] max-w-5xl -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl ring-1 ring-slate-200 focus:outline-none sm:p-6">
          {/* Header */}
          <div className="mb-4 flex items-start justify-between gap-3 border-b border-slate-100 pb-3.5">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-orange-100 text-orange-600">
                  <Sparkles className="h-4 w-4" />
                </span>
                <Dialog.Title className="text-base font-bold text-slate-900 sm:text-lg">
                  AI Bill Photo → Recipe & Inventory
                </Dialog.Title>
                {statusQ.data ? (
                  <Badge tone={aiConfigured ? 'green' : 'amber'}>
                    {aiConfigured ? `AI Vision Ready (${statusQ.data.model})` : 'Demo Mode · No AI key'}
                  </Badge>
                ) : null}
              </div>
              <Dialog.Description className="mt-1 text-xs text-slate-500">
                Snap or upload a bill photo. The AI agent identifies products, matches inventory items, builds the recipe, and posts ledger stock updates atomically.
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button type="button" className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Close">
                <X className="h-5 w-5" />
              </button>
            </Dialog.Close>
          </div>

          {/* Stepper */}
          <div className="mb-5 flex items-center gap-2 text-xs font-semibold">
            {[
              { id: 'capture', label: '1. Click / Upload Bill' },
              { id: 'review', label: '2. Review AI Match & Recipe' },
              { id: 'done', label: '3. Inventory Updated' },
            ].map((s, idx) => {
              const active = step === s.id;
              const passed = (step === 'review' && idx === 0) || (step === 'done' && idx < 2);
              return (
                <div key={s.id} className="flex items-center gap-2">
                  <span className={cn('rounded-full px-2.5 py-1 transition-colors', active ? 'bg-orange-600 text-white' : passed ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500')}>
                    {s.label}
                  </span>
                  {idx < 2 ? <ArrowRight className="h-3.5 w-3.5 text-slate-300" /> : null}
                </div>
              );
            })}
          </div>

          <ErrorNote error={error} className="mb-4" />

          {/* ─────────── STEP 1: CAPTURE ─────────── */}
          {step === 'capture' ? (
            <div className="space-y-4">
              {!aiConfigured && statusQ.data ? (
                <div className="flex flex-wrap items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-900">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">Live AI Vision key is not configured yet</p>
                    <p className="mt-0.5 text-amber-800">
                      Set <code className="rounded bg-amber-100 px-1 py-0.5 font-mono text-[11px]">GEMINI_API_KEY</code> in <code className="rounded bg-amber-100 px-1 py-0.5 font-mono text-[11px]">apps/api/.env</code> to scan real photos with Gemini. You can still test the complete workflow right now using the sample bill demo.
                    </p>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => void runAnalyze(true)} loading={analyzing}>
                    <Sparkles className="h-3.5 w-3.5" /> Try sample bill
                  </Button>
                </div>
              ) : null}

              {/* Hidden file inputs */}
              <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="hidden" onChange={(e) => pickFile(e.target.files?.[0])} />
              <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => pickFile(e.target.files?.[0])} />

              {cameraActive ? (
                <div className="overflow-hidden rounded-xl border border-slate-300 bg-slate-950">
                  <video ref={videoRef} playsInline muted className="max-h-[380px] w-full object-contain" />
                  <div className="flex items-center justify-center gap-3 bg-slate-900 p-3">
                    <Button variant="outline" onClick={stopCamera}>Cancel camera</Button>
                    <Button onClick={captureSnapshot}>
                      <Camera className="h-4 w-4" /> Capture bill photo
                    </Button>
                  </div>
                </div>
              ) : previewUrl ? (
                <div className="grid gap-4 md:grid-cols-[1.2fr_1fr]">
                  <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-900/5 p-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={previewUrl} alt="Selected bill preview" className="mx-auto max-h-[360px] rounded-lg object-contain" />
                  </div>
                  <div className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                    <div className="space-y-2">
                      <h3 className="text-sm font-bold text-slate-900">Ready to analyze</h3>
                      <p className="text-xs text-slate-600">{selectedFile?.name} · {selectedFile ? `${Math.round(selectedFile.size / 1024)} KB` : ''}</p>
                      <ul className="space-y-1.5 pt-2 text-xs text-slate-600">
                        <li className="flex items-center gap-2"><CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> Detects vendor, bill number, date & line items</li>
                        <li className="flex items-center gap-2"><CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> Matches products to your live inventory catalog</li>
                        <li className="flex items-center gap-2"><CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> Suggests recipe name, units & food cost</li>
                      </ul>
                    </div>
                    <div className="space-y-2">
                      <Button className="w-full" size="lg" onClick={() => void runAnalyze(false)} loading={analyzing}>
                        <Sparkles className="h-4 w-4" /> Analyze Bill with AI
                      </Button>
                      {aiNotConfiguredInfo ? (
                        <Button className="w-full" variant="secondary" onClick={() => void runAnalyze(true)} loading={analyzing}>
                          Run Demo Extraction on This Photo
                        </Button>
                      ) : null}
                      <div className="flex gap-2">
                        <Button className="flex-1" variant="outline" size="sm" onClick={() => void startLiveCamera()}>
                          <Camera className="h-3.5 w-3.5" /> Retake
                        </Button>
                        <Button className="flex-1" variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>
                          <Upload className="h-3.5 w-3.5" /> Change file
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div
                  onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={(e) => { e.preventDefault(); setDragActive(false); pickFile(e.dataTransfer.files?.[0]); }}
                  className={cn(
                    'flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-12 text-center transition-colors',
                    dragActive ? 'border-orange-500 bg-orange-50/70' : 'border-slate-300 bg-slate-50/60 hover:border-orange-300',
                  )}
                >
                  <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-orange-100 text-orange-600">
                    <ImagePlus className="h-7 w-7" />
                  </div>
                  <h3 className="text-base font-bold text-slate-900">Click or drop a bill photo</h3>
                  <p className="mt-1 max-w-md text-xs text-slate-500">
                    Take a clear photo of your ingredient purchase bill or kitchen prep receipt (JPG, PNG, WEBP). The AI agent will extract the products and prepare your recipe & stock update.
                  </p>
                  <div className="mt-5 flex flex-wrap justify-center gap-2.5">
                    <Button size="lg" onClick={() => void startLiveCamera()}>
                      <Camera className="h-4 w-4" /> Take photo with camera
                    </Button>
                    <Button size="lg" variant="outline" onClick={() => fileInputRef.current?.click()}>
                      <Upload className="h-4 w-4" /> Upload bill image
                    </Button>
                  </div>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-3 text-xs text-slate-500">
                    <button type="button" className="font-semibold text-orange-700 hover:underline" onClick={() => void runAnalyze(true)}>
                      Try sample bill (Demo)
                    </button>
                    <span>·</span>
                    <button type="button" className="hover:text-slate-800 hover:underline" onClick={startManualBlank}>
                      Enter bill lines manually
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : null}

          {/* ─────────── STEP 2: REVIEW & APPLY ─────────── */}
          {step === 'review' ? (
            <div className="space-y-4">
              {isDemo ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  <b>Demo sample loaded:</b> Quantities and prices below are sample data matched against your live catalog so you can test creating a recipe and updating inventory.
                </div>
              ) : null}
              {warnings.length > 0 && !isDemo ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  {warnings.map((w, i) => <div key={i}>• {w}</div>)}
                </div>
              ) : null}
              {aiSummary ? (
                <div className="flex items-start gap-2 rounded-xl border border-orange-100 bg-orange-50/60 px-3 py-2 text-xs text-slate-700">
                  <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-orange-600" />
                  <span>{aiSummary}</span>
                </div>
              ) : null}

              {/* Top controls: bill info + stock mode + location */}
              <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 lg:grid-cols-[auto_1fr]">
                {previewUrl || uploadedImageUrl ? (
                  <div className="hidden overflow-hidden rounded-lg border border-slate-200 bg-white lg:block lg:w-28">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={previewUrl || uploadedImageUrl || ''} alt="Scanned bill" className="h-28 w-28 object-cover" />
                  </div>
                ) : null}
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <Field label="Inventory action" required>
                    <Select value={stockMode} onChange={(e) => setStockMode(e.target.value as 'STOCK_IN' | 'STOCK_OUT')}>
                      <option value="STOCK_IN">Add to stock (Purchase bill)</option>
                      <option value="STOCK_OUT">Deduct from stock (Usage / prep)</option>
                    </Select>
                  </Field>
                  <Field label={`Location (${outlet?.code ?? 'Outlet'})`} required>
                    <Select value={locationId} onChange={(e) => setLocationId(e.target.value)}>
                      <option value="">Select location…</option>
                      {locations.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.code})</option>)}
                    </Select>
                  </Field>
                  <Field label="Vendor / supplier">
                    <Input value={vendorName} onChange={(e) => setVendorName(e.target.value)} placeholder="e.g. FreshFarm Market" />
                  </Field>
                  <Field label="Bill / invoice #">
                    <Input value={billNumber} onChange={(e) => setBillNumber(e.target.value)} placeholder="e.g. INV-1042" />
                  </Field>
                </div>
              </div>

              {stockMode === 'STOCK_IN' ? (
                <label className="flex w-fit cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                  <input type="checkbox" checked={updateUnitCosts} onChange={(e) => setUpdateUnitCosts(e.target.checked)} className="h-3.5 w-3.5 accent-orange-600" />
                  Update ingredient unit costs from this bill (improves recipe food cost accuracy)
                </label>
              ) : null}

              {/* Extracted Products Table */}
              <div className="rounded-xl border border-slate-200">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-3.5 py-2.5">
                  <div className="text-xs font-bold uppercase tracking-wide text-slate-600">
                    Detected products ({lines.length}) · Bill total {inr(totals.billTotal)}
                  </div>
                  <Button size="sm" variant="outline" onClick={addLine}><Plus className="h-3.5 w-3.5" /> Add product</Button>
                </div>
                <div className="max-h-[300px] overflow-auto">
                  <table className="w-full min-w-[780px] border-collapse text-left text-xs">
                    <thead className="sticky top-0 z-10 bg-white text-[10px] font-semibold uppercase tracking-wide text-slate-500 shadow-[inset_0_-1px_0_#e2e8f0]">
                      <tr>
                        <th className="px-2.5 py-2">Bill Item</th>
                        <th className="px-2.5 py-2">Inventory Match</th>
                        <th className="px-2.5 py-2 w-24">Qty</th>
                        <th className="px-2.5 py-2 w-24">Unit</th>
                        <th className="px-2.5 py-2 w-28">Unit Price (₹)</th>
                        <th className="px-2.5 py-2 text-center w-16">Stock</th>
                        <th className="px-2.5 py-2 text-center w-16">Recipe</th>
                        <th className="px-2.5 py-2 w-10" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {lines.map((line) => {
                        const preview = computeBasePreview(line);
                        const confTone = line.createNewItem ? 'amber' : line.matchConfidence >= 0.8 ? 'green' : line.matchConfidence >= 0.55 ? 'blue' : 'slate';
                        return (
                          <tr key={line.key} className="align-top hover:bg-slate-50/50">
                            <td className="px-2.5 py-2">
                              <Input
                                value={line.rawName}
                                onChange={(e) => updateLine(line.key, { rawName: e.target.value, ...(line.createNewItem && !line.newItemName ? { newItemName: e.target.value } : {}) })}
                                placeholder="Product name"
                                className="h-8 text-xs"
                              />
                              <div className="mt-1 flex items-center gap-1.5">
                                <Badge tone={confTone} className="text-[10px]">
                                  {line.createNewItem ? 'New item' : `${Math.round(line.matchConfidence * 100)}% match`}
                                </Badge>
                                {preview.text ? (
                                  <span className={cn('text-[10px]', preview.mismatch ? 'font-semibold text-rose-600' : 'text-slate-400')}>
                                    {preview.text}
                                  </span>
                                ) : null}
                              </div>
                            </td>
                            <td className="px-2.5 py-2">
                              <Select
                                className="h-8 text-xs"
                                value={line.createNewItem ? '__NEW__' : line.inventoryItemId}
                                onChange={(e) => {
                                  if (e.target.value === '__NEW__') {
                                    updateLine(line.key, { createNewItem: true, inventoryItemId: '', newItemName: line.rawName });
                                  } else {
                                    updateLine(line.key, { createNewItem: false, inventoryItemId: e.target.value });
                                  }
                                }}
                              >
                                <option value="">Select item…</option>
                                <option value="__NEW__">+ Create new inventory item</option>
                                {invItems.filter((i) => i.isActive).map((i) => (
                                  <option key={i.id} value={i.id}>{i.name} ({i.baseUnit?.code})</option>
                                ))}
                              </Select>
                              {line.createNewItem ? (
                                <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                                  <Input
                                    value={line.newItemName}
                                    onChange={(e) => updateLine(line.key, { newItemName: e.target.value })}
                                    placeholder="New item name"
                                    className="h-7 text-[11px]"
                                  />
                                  <Select
                                    value={line.newItemCategoryId}
                                    onChange={(e) => updateLine(line.key, { newItemCategoryId: e.target.value })}
                                    className="h-7 text-[11px]"
                                  >
                                    <option value="">Category</option>
                                    {invCats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                                  </Select>
                                </div>
                              ) : null}
                            </td>
                            <td className="px-2.5 py-2">
                              <Input
                                type="number"
                                min={0}
                                step="0.01"
                                value={line.quantity}
                                onChange={(e) => updateLine(line.key, { quantity: e.target.value })}
                                className="h-8 text-xs tabular-nums"
                              />
                            </td>
                            <td className="px-2.5 py-2">
                              <Select
                                value={line.unitId}
                                onChange={(e) => updateLine(line.key, { unitId: e.target.value })}
                                className="h-8 text-xs"
                              >
                                {uoms.map((u) => <option key={u.id} value={u.id}>{u.code}</option>)}
                              </Select>
                            </td>
                            <td className="px-2.5 py-2">
                              <Input
                                type="number"
                                min={0}
                                step="0.01"
                                value={line.unitPrice}
                                onChange={(e) => updateLine(line.key, { unitPrice: e.target.value })}
                                className="h-8 text-xs tabular-nums"
                              />
                            </td>
                            <td className="px-2.5 py-2.5 text-center">
                              <input
                                type="checkbox"
                                checked={line.updateInventory}
                                onChange={(e) => updateLine(line.key, { updateInventory: e.target.checked })}
                                className="h-4 w-4 accent-orange-600"
                                aria-label="Update inventory"
                              />
                            </td>
                            <td className="px-2.5 py-2.5 text-center">
                              <input
                                type="checkbox"
                                checked={line.includeInRecipe}
                                onChange={(e) => updateLine(line.key, { includeInRecipe: e.target.checked })}
                                className="h-4 w-4 accent-orange-600"
                                aria-label="Include in recipe"
                              />
                            </td>
                            <td className="px-2.5 py-2">
                              <Button variant="ghost" size="icon" className="h-8 w-8 text-rose-500 hover:bg-rose-50" onClick={() => removeLine(line.key)} aria-label="Remove product">
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Recipe Configuration */}
              <div className="rounded-xl border border-slate-200 p-3.5">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                    <ChefHat className="h-4 w-4 text-orange-600" />
                    Recipe Link & Creation
                  </div>
                  <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-0.5 text-xs font-medium">
                    {[
                      { id: 'CREATE', label: 'Create new recipe' },
                      { id: 'NEW_VERSION', label: 'Update existing recipe' },
                      { id: 'NONE', label: 'Inventory only' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setRecipeMode(opt.id as 'CREATE' | 'NEW_VERSION' | 'NONE')}
                        className={cn(
                          'rounded-md px-2.5 py-1 transition-colors',
                          recipeMode === opt.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900',
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {recipeMode === 'CREATE' ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-4 text-xs">
                      <label className="flex cursor-pointer items-center gap-1.5 font-medium text-slate-700">
                        <input type="radio" checked={menuTarget === 'EXISTING'} onChange={() => setMenuTarget('EXISTING')} className="accent-orange-600" />
                        Link to existing menu dish
                      </label>
                      <label className="flex cursor-pointer items-center gap-1.5 font-medium text-slate-700">
                        <input type="radio" checked={menuTarget === 'NEW'} onChange={() => setMenuTarget('NEW')} className="accent-orange-600" />
                        Create new dish on menu
                      </label>
                    </div>

                    {menuTarget === 'EXISTING' ? (
                      <div className="grid gap-3 sm:grid-cols-2">
                        <Field label="Menu dish" required hint={unassignedMenuItems.length === 0 ? 'All active dishes already have recipes — create a new dish or pick "Update existing recipe".' : undefined}>
                          <Select value={menuItemId} onChange={(e) => {
                            setMenuItemId(e.target.value);
                            const m = unassignedMenuItems.find((x) => x.id === e.target.value);
                            if (m && !recipeName) setRecipeName(`${m.name} — Standard Recipe`);
                          }}>
                            <option value="">Select dish…</option>
                            {unassignedMenuItems.map((m) => (
                              <option key={m.id} value={m.id}>{m.name} ({inr(m.basePrice)})</option>
                            ))}
                          </Select>
                        </Field>
                        <Field label="Recipe name" required>
                          <Input value={recipeName} onChange={(e) => setRecipeName(e.target.value)} placeholder="e.g. Paneer Butter Masala — Standard" />
                        </Field>
                      </div>
                    ) : (
                      <div className="grid gap-3 sm:grid-cols-4">
                        <Field label="New dish name" required className="sm:col-span-2">
                          <Input value={newDishName} onChange={(e) => {
                            setNewDishName(e.target.value);
                            setRecipeName(e.target.value ? `${e.target.value} — Recipe` : '');
                          }} placeholder="e.g. Chef Special Paneer Curry" />
                        </Field>
                        <Field label="Menu category">
                          <Select value={newDishCategoryId} onChange={(e) => setNewDishCategoryId(e.target.value)}>
                            {menuCats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                          </Select>
                        </Field>
                        <Field label="Selling price (₹)">
                          <Input type="number" min={0} value={newDishPrice} onChange={(e) => setNewDishPrice(e.target.value)} />
                        </Field>
                      </div>
                    )}

                    <div className="grid gap-3 sm:grid-cols-[120px_140px_1fr]">
                      <Field label="Yield qty" required>
                        <Input type="number" min={0.1} step="0.5" value={yieldQty} onChange={(e) => setYieldQty(e.target.value)} />
                      </Field>
                      <Field label="Yield unit">
                        <Input value={yieldUnit} onChange={(e) => setYieldUnit(e.target.value)} placeholder="portion" />
                      </Field>
                      <Field label="Preparation notes (optional)">
                        <Input value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="Optional cooking method / prep instructions" />
                      </Field>
                    </div>
                  </div>
                ) : recipeMode === 'NEW_VERSION' ? (
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field label="Existing recipe" required className="sm:col-span-2">
                      <Select value={targetRecipeId} onChange={(e) => {
                        setTargetRecipeId(e.target.value);
                        const r = recipes.find((x) => x.id === e.target.value);
                        if (r) setRecipeName(r.name);
                      }}>
                        <option value="">Select recipe to version…</option>
                        {recipes.map((r) => (
                          <option key={r.id} value={r.id}>{r.name} (v{r.currentVersion?.version ?? 1} → v{(r.currentVersion?.version ?? 1) + 1})</option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="Yield qty">
                      <Input type="number" min={0.1} step="0.5" value={yieldQty} onChange={(e) => setYieldQty(e.target.value)} />
                    </Field>
                    <Field label="Notes / method" className="sm:col-span-3">
                      <Textarea rows={2} value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="Previous version stays intact for historical orders and costing." />
                    </Field>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">Only inventory stock levels will be updated; no recipe will be created or modified.</p>
                )}
              </div>

              {/* Footer summary & submit */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                  <span><b>{totals.invCount}</b> stock {stockMode === 'STOCK_IN' ? 'additions' : 'deductions'}</span>
                  {recipeMode !== 'NONE' ? (
                    <>
                      <span>·</span>
                      <span><b>{totals.recipeCount}</b> recipe ingredients</span>
                      <span>·</span>
                      <span>Est. cost / serving: <b className="text-orange-700">{inr(totals.costPerServing)}</b></span>
                    </>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  <Button variant="outline" onClick={() => setStep('capture')} disabled={applying}>Back</Button>
                  <Button onClick={submitApply} loading={applying}>
                    {applying ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                    {recipeMode === 'NONE' ? 'Update Inventory' : 'Apply to Inventory & Save Recipe'}
                  </Button>
                </div>
              </div>
            </div>
          ) : null}

          {/* ─────────── STEP 3: SUCCESS ─────────── */}
          {step === 'done' && applyResult ? (
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-600" />
                <div>
                  <h3 className="text-sm font-bold text-emerald-900">Bill processed & inventory ledger updated</h3>
                  <p className="mt-0.5 text-xs text-emerald-800">
                    Reference <b>{applyResult.referenceNo}</b> · {applyResult.locationName} · {applyResult.movements.length} stock movement(s) posted atomically.
                  </p>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                {applyResult.recipe ? (
                  <div className="rounded-xl border border-slate-200 p-4">
                    <div className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-500">
                      <FlaskConical className="h-4 w-4 text-orange-600" /> Recipe {applyResult.recipe.action === 'CREATED' ? 'Created' : 'Versioned'}
                    </div>
                    <div className="text-base font-bold text-slate-900">{applyResult.recipe.name}</div>
                    <div className="mt-1 text-xs text-slate-600">
                      Dish: <b>{applyResult.recipe.menuItemName}</b> · Version <b>v{applyResult.recipe.version}</b> · {applyResult.recipe.ingredientCount} ingredients
                    </div>
                    <div className="mt-3 flex gap-4 text-xs">
                      <div><span className="text-slate-500">Batch cost:</span> <b>{inr(applyResult.recipe.totalCost)}</b></div>
                      <div><span className="text-slate-500">Cost / serving:</span> <b className="text-orange-700">{inr(applyResult.recipe.costPerServing)}</b></div>
                    </div>
                  </div>
                ) : null}

                {applyResult.createdItems.length > 0 ? (
                  <div className="rounded-xl border border-slate-200 p-4">
                    <div className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-500">
                      <PackagePlus className="h-4 w-4 text-blue-600" /> New Inventory Items Created ({applyResult.createdItems.length})
                    </div>
                    <ul className="space-y-1 text-xs text-slate-700">
                      {applyResult.createdItems.map((it) => (
                        <li key={it.id} className="flex items-center justify-between">
                          <span className="font-medium">{it.name}</span>
                          <code className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">{it.sku} · {it.baseUnitCode}</code>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>

              {applyResult.movements.length > 0 ? (
                <div className="overflow-hidden rounded-xl border border-slate-200">
                  <div className="border-b border-slate-100 bg-slate-50 px-4 py-2 text-xs font-bold uppercase tracking-wide text-slate-500">
                    Posted Stock Movements
                  </div>
                  <div className="max-h-56 overflow-y-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-white text-[10px] uppercase text-slate-500">
                        <tr>
                          <th className="px-4 py-2">Item</th>
                          <th className="px-4 py-2">Type</th>
                          <th className="px-4 py-2 text-right">Change</th>
                          <th className="px-4 py-2 text-right">On hand after</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {applyResult.movements.map((m) => (
                          <tr key={m.movementId}>
                            <td className="px-4 py-2 font-medium text-slate-900">{m.itemName}</td>
                            <td className="px-4 py-2"><Badge tone={m.quantityDelta >= 0 ? 'green' : 'amber'}>{m.movementType}</Badge></td>
                            <td className={cn('px-4 py-2 text-right font-semibold tabular-nums', m.quantityDelta >= 0 ? 'text-emerald-700' : 'text-rose-600')}>
                              {m.quantityDelta >= 0 ? '+' : ''}{num(m.quantityDelta, 3)} {m.unitCode}
                            </td>
                            <td className="px-4 py-2 text-right tabular-nums text-slate-700">{num(m.onHandAfter, 3)} {m.unitCode}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-4">
                <Button variant="outline" onClick={resetAll}>
                  <Camera className="h-4 w-4" /> Scan another bill
                </Button>
                {applyResult.recipe ? (
                  <Link href="/recipes" onClick={handleClose}>
                    <Button variant="outline"><FlaskConical className="h-4 w-4" /> Open Recipes</Button>
                  </Link>
                ) : null}
                <Button onClick={handleClose}>Done</Button>
              </div>
            </div>
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
