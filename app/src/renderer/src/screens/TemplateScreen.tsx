import { useCallback, useEffect, useMemo, useState } from 'react'
import { Download, FolderOpen, ShieldAlert, Upload } from 'lucide-react'
import { ConfigPackDialog, summarizeImport } from '@/components/ConfigPackDialog'
import { PairListEditor, newPairRow, type PairRow } from '@/components/PairListEditor'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Spinner } from '@/components/ui/spinner'
import type { PackImportResult, PackPreviewResult } from '@shared/types/pack'
import { findDuplicates } from '@/lib/duplicates'
import { ipcErrorMessage } from '@/lib/ipc-error'
import { dirName } from '@/lib/paths'
import { useAppStore } from '@/store/app-store'
import { useSaveShortcut, useUnsavedGuard } from '@/store/nav'

export function TemplateScreen() {
  const { template, saveTemplate, reload, jksItems, groups } = useAppStore()
  const [rows, setRows] = useState<PairRow[]>([])
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState<{
    kind: 'ok' | 'error'
    text: string
    /** 导出成功后落在哪个文件上，用来给「打开所在目录」 */
    path?: string
    /** 导入结果的逐条明细，摘要一句话说不清「另存成了什么名字」 */
    notes?: string[]
  } | null>(null)
  const [packPreview, setPackPreview] = useState<PackPreviewResult | null>(null)
  const [packBusy, setPackBusy] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  // 默认带凭据，保持原来的行为；勾上就是初始配置包
  const [credentialFree, setCredentialFree] = useState(false)

  // 首次加载与每次保存后用存储里的内容重置草稿
  useEffect(() => {
    setRows(template.suffixes.map((item) => newPairRow(item.suffix, item.alias)))
    setDirty(false)
  }, [template])

  const duplicates = useMemo(() => findDuplicates(rows.map((row) => row.key)), [rows])
  const hasEmpty = rows.some((row) => row.key.trim() === '')

  const handleChange = (next: PairRow[]) => {
    setRows(next)
    setDirty(true)
    setStatus(null)
  }

  const handleSave = useCallback(async () => {
    if (hasEmpty) {
      setStatus({ kind: 'error', text: '后缀不能为空。' })
      return
    }
    if (duplicates.length > 0) {
      setStatus({ kind: 'error', text: `后缀重复：${duplicates.join('、')}。` })
      return
    }
    setSaving(true)
    try {
      await saveTemplate({
        version: 1,
        suffixes: rows.map((row) => ({ suffix: row.key.trim(), alias: row.alias.trim() })),
      })
      setStatus({ kind: 'ok', text: '模板已保存。' })
    } catch (error) {
      setStatus({ kind: 'error', text: ipcErrorMessage(error) })
    } finally {
      setSaving(false)
    }
  }, [hasEmpty, duplicates, rows, saveTemplate])

  /* Ctrl+S 与页面上的「保存模板」走同一个动作 */
  useSaveShortcut(
    'template',
    useCallback(() => {
      void handleSave()
    }, [handleSave]),
  )

  /* 有没保存的改动时，关窗口会被拦一下（切页不会：页面一直挂着，切回来内容还在） */
  useUnsavedGuard(dirty ? '后缀表的改动' : null)

  /* 导出前的清单：先让人看清包里有什么，再弹系统保存框 */
  const exportSummary = useMemo(() => {
    const jksBytes = jksItems.reduce((total, item) => total + (item.fileSize ?? 0), 0)
    return {
      jksCount: jksItems.length,
      jksNames: jksItems.map((item) => item.displayName),
      jksKb: Math.round(jksBytes / 1024),
      groupCount: groups.length,
      templateCount: template.suffixes.length,
    }
  }, [jksItems, groups, template])

  const runExport = async () => {
    setStatus(null)
    setPackBusy(true)
    try {
      const result = await window.api.exportConfigPack(!credentialFree)
      if (result.canceled) {
        return
      }
      const size = Math.round((result.totalBytes ?? 0) / 1024)
      const suffix = result.credentialFree === true ? '（不含签名凭据）' : ''
      setStatus({
        kind: 'ok',
        text: `已导出配置包${suffix}：${result.path}（${result.fileCount ?? 0} 个文件，${size} KB）`,
        path: result.path ?? undefined,
      })
    } catch (error) {
      setStatus({ kind: 'error', text: ipcErrorMessage(error) })
    } finally {
      setPackBusy(false)
    }
  }

  const handlePickPack = async () => {
    setStatus(null)
    setPackBusy(true)
    try {
      const preview = await window.api.pickConfigPack()
      if (preview.canceled) {
        return
      }
      setPackPreview(preview)
    } catch (error) {
      setStatus({ kind: 'error', text: ipcErrorMessage(error) })
    } finally {
      setPackBusy(false)
    }
  }

  const handleImported = async (result: PackImportResult) => {
    setPackPreview(null)
    /* 摘要只留一句话，逐条明细（尤其是「另存成了什么名字」）挂在下面单独列 */
    setStatus({ kind: 'ok', text: `导入完成：${summarizeImport(result)}。`, notes: result.notes })
    // 导入会同时改 jks 与模板，整份重载，界面立刻反映新数据
    await reload()
  }

  return (
    <div className="flex flex-col gap-4">
      {status ? (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <p
              className={
                status.kind === 'error' ? 'text-sm text-destructive' : 'text-sm text-success'
              }
              role={status.kind === 'error' ? 'alert' : 'status'}
            >
              {status.text}
            </p>
            {status.path ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  void window.api.openPath(dirName(status.path ?? ''))
                }}
              >
                <FolderOpen />
                打开所在目录
              </Button>
            ) : null}
          </div>
          {status.notes && status.notes.length > 0 ? (
            <ul className="flex flex-col gap-1 rounded-md border px-3 py-2 text-xs text-muted-foreground">
              {status.notes.map((note, index) => (
                <li key={index}>{note}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>
            后缀表
            {dirty ? <Badge variant="warning">未保存</Badge> : null}
          </CardTitle>
          <CardAction>
            <Button onClick={handleSave} disabled={saving || !dirty} size="sm">
              {saving ? <Spinner /> : null}
              {saving ? '保存中…' : '保存'}
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          <PairListEditor
            rows={rows}
            onChange={handleChange}
            keyLabel="后缀"
            keyPlaceholder="例如 gf"
            aliasPlaceholder="例如 官方"
            emptyHint="暂无后缀"
            selectable
            filterable
            duplicates={duplicates}
            bulkPaste
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>配置包</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              onClick={() => {
                setStatus(null)
                setExportOpen(true)
              }}
              disabled={packBusy}
            >
              <Download />
              导出配置包
            </Button>
            <Button variant="outline" onClick={handlePickPack} disabled={packBusy}>
              <Upload />
              导入配置包
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <div className="flex items-center gap-2">
              <Checkbox
                id="pack-credential-free"
                checked={credentialFree}
                onCheckedChange={(checked) => setCredentialFree(checked === true)}
                disabled={packBusy}
              />
              <Label htmlFor="pack-credential-free" className="text-sm font-normal">
                不含签名凭据
              </Label>
            </div>
            {credentialFree ? null : (
              <span className="flex items-center gap-1 text-xs text-destructive">
                <ShieldAlert className="size-3.5 shrink-0" />
                含明文密码与私钥
              </span>
            )}
          </div>
        </CardContent>
      </Card>

      <Dialog
        open={exportOpen}
        onOpenChange={(open) => {
          if (!open) {
            setExportOpen(false)
          }
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>导出配置包</DialogTitle>
          </DialogHeader>

          <ul className="flex flex-col gap-1.5 text-sm">
            {credentialFree ? (
              <li className="text-muted-foreground">
                不含签名凭据：包里只有模板（{exportSummary.templateCount} 条后缀），签名文件、渠道列表与分组都不带。
              </li>
            ) : (
              <>
                <li>
                  签名文件：{exportSummary.jksCount} 个
                  {exportSummary.jksCount > 0 ? `（${exportSummary.jksNames.join('、')}）` : ''}
                  ，副本合计约 {exportSummary.jksKb} KB
                </li>
                <li>渠道列表：{exportSummary.groupCount} 份</li>
                <li>模板：{exportSummary.templateCount} 条后缀</li>
              </>
            )}
          </ul>

          {credentialFree ? null : (
            <p className="flex items-start gap-1.5 text-xs text-destructive">
              <ShieldAlert className="mt-0.5 size-3.5 shrink-0" />
              <span>包含明文密码与私钥</span>
            </p>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setExportOpen(false)}>
              取消
            </Button>
            <Button
              onClick={() => {
                setExportOpen(false)
                void runExport()
              }}
            >
              选择保存位置
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfigPackDialog
        preview={packPreview}
        localTemplateCount={template.suffixes.length}
        onClose={() => setPackPreview(null)}
        onImported={handleImported}
      />
    </div>
  )
}
