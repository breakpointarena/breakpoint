"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { ImagePlus, Loader2, Pencil, Save, X } from "lucide-react";
import { toast } from "sonner";
import { updateCustomerAction } from "@/app/(admin)/admin/customers/actions";
import { uploadImage } from "@/lib/storage/imageUpload";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface EditableCustomer {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  date_of_birth: string | null;
  photo_url?: string | null;
}

interface EditCustomerButtonProps {
  customer: EditableCustomer;
  onUpdated: () => Promise<void>;
}

const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

export function EditCustomerButton({ customer, onUpdated }: EditCustomerButtonProps) {
  const [open, setOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [name, setName] = useState(customer.name);
  const [phone, setPhone] = useState(customer.phone);
  const [email, setEmail] = useState(customer.email || "");
  const [dateOfBirth, setDateOfBirth] = useState(customer.date_of_birth?.slice(0, 10) || "");
  const [localFile, setLocalFile] = useState<File | null>(null);
  const [photoRemoved, setPhotoRemoved] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const objectUrl = useMemo(
    () => (localFile ? URL.createObjectURL(localFile) : null),
    [localFile]
  );

  useEffect(() => {
    if (!objectUrl) return;
    return () => URL.revokeObjectURL(objectUrl);
  }, [objectUrl]);

  const previewUrl = objectUrl ?? (photoRemoved ? null : customer.photo_url || null);

  const handleChoosePhoto = (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Choose an image file");
      return;
    }
    if (file.size > MAX_PHOTO_BYTES) {
      toast.error("Photo must be 8 MB or smaller");
      return;
    }
    setLocalFile(file);
    setPhotoRemoved(false);
  };

  const handleRemovePhoto = () => {
    setLocalFile(null);
    setPhotoRemoved(true);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (isPending) return;
    if (nextOpen) {
      setName(customer.name);
      setPhone(customer.phone);
      setEmail(customer.email || "");
      setDateOfBirth(customer.date_of_birth?.slice(0, 10) || "");
      setLocalFile(null);
      setPhotoRemoved(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
    setOpen(nextOpen);
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    startTransition(async () => {
      let nextPhotoUrl = photoRemoved ? "" : customer.photo_url || "";

      if (localFile) {
        const uploaded = await uploadImage("customer-photos", localFile);
        if ("error" in uploaded) {
          toast.error("Photo upload failed", { description: uploaded.error });
          return;
        }
        nextPhotoUrl = uploaded.url;
      }

      const result = await updateCustomerAction({
        id: customer.id,
        name,
        phone,
        email,
        date_of_birth: dateOfBirth,
        photo_url: nextPhotoUrl,
      });

      if (!result.success) {
        toast.error("Could not update customer", { description: result.error });
        return;
      }

      toast.success("Customer details updated");
      setOpen(false);
      await onUpdated();
    });
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label={`Edit details for ${customer.name}`}
          title={`Edit details for ${customer.name}`}
          className="h-9 w-9 rounded-lg text-zinc-400 hover:text-primary"
        >
          <Pencil className="h-4 w-4" />
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg border-[#27272a] bg-[var(--background)] text-white">
        <div className="space-y-1 pr-6">
          <DialogTitle className="text-lg font-black uppercase">Edit Customer</DialogTitle>
          <p className="text-sm text-secondary-content">Update this customer&apos;s profile details.</p>
        </div>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor={`edit-customer-photo-${customer.id}`}>Photo (optional)</Label>
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[#27272a] bg-[var(--surface)] p-3">
              <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[#3f3f46] bg-[var(--background)] text-lg font-black text-primary">
                {previewUrl ? (
                  <img
                    src={previewUrl}
                    alt={`${name || customer.name} profile photo`}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  (name || customer.name || "?").trim().charAt(0).toUpperCase()
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-1.5">
                <input
                  ref={fileInputRef}
                  id={`edit-customer-photo-${customer.id}`}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/avif"
                  className="sr-only"
                  onChange={(event) => handleChoosePhoto(event.target.files?.[0])}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={isPending}
                    onClick={() => fileInputRef.current?.click()}
                    className="h-8 border-[#3f3f46] bg-[var(--background)] px-3 text-xs font-semibold text-white hover:border-primary hover:text-primary"
                  >
                    <ImagePlus className="mr-1.5 h-3.5 w-3.5" />
                    {previewUrl ? "Change photo" : "Load photo"}
                  </Button>
                  {previewUrl && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={isPending}
                      onClick={handleRemovePhoto}
                      className="h-8 px-2.5 text-xs text-rose-400 hover:bg-rose-500/10 hover:text-rose-300"
                    >
                      <X className="mr-1 h-3.5 w-3.5" />
                      Remove
                    </Button>
                  )}
                </div>
                <p className="text-[11px] text-secondary-content">
                  {localFile
                    ? localFile.name
                    : photoRemoved
                      ? "Photo will be removed when you save."
                      : "JPG, PNG, WebP, or AVIF · up to 8 MB"}
                </p>
              </div>
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor={`edit-customer-name-${customer.id}`}>Name</Label>
            <Input
              id={`edit-customer-name-${customer.id}`}
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={100}
              autoComplete="name"
              required
              className="border-[#3f3f46] bg-[var(--surface)] text-white"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`edit-customer-phone-${customer.id}`}>Mobile number</Label>
            <Input
              id={`edit-customer-phone-${customer.id}`}
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              type="tel"
              inputMode="numeric"
              maxLength={15}
              autoComplete="tel"
              required
              className="border-[#3f3f46] bg-[var(--surface)] text-white"
            />
            <p className="text-xs text-secondary-content">Enter a 10-digit number, with or without the +91 country code.</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor={`edit-customer-email-${customer.id}`}>Email (optional)</Label>
            <Input
              id={`edit-customer-email-${customer.id}`}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              type="email"
              maxLength={100}
              autoComplete="email"
              className="border-[#3f3f46] bg-[var(--surface)] text-white"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`edit-customer-dob-${customer.id}`}>Date of birth (optional)</Label>
            <Input
              id={`edit-customer-dob-${customer.id}`}
              value={dateOfBirth}
              onChange={(event) => setDateOfBirth(event.target.value)}
              type="date"
              className="border-[#3f3f46] bg-[var(--surface)] text-white"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" disabled={isPending} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isPending} className="bg-gradient-primary font-bold text-[var(--button-text)]">
              {isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
              Save Changes
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
