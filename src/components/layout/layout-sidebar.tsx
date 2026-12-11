import {
  AppsRounded,
  ComputerOutlined,
  DownloadRounded,
  LanguageOutlined,
  SettingsOutlined,
  WifiOutlined,
} from '@mui/icons-material'
import { Box, Button, List, SvgIcon, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'

import iconDark from '@/assets/image/icon_dark.svg?react'
import iconLight from '@/assets/image/icon_light.svg?react'
import { PowerButton } from '@/components/routing/power-button'
import { useAppUpdate } from '@/hooks/use-app-update'
import { navItems } from '@/pages/_navigation'
import { getInstalledApplications } from '@/services/cmds'
import { useQuery } from '@/services/query-client'

import { LayoutItem } from './layout-item'

interface LayoutSidebarProps {
  isDark: boolean
  isCollapsed: boolean
}

export const LayoutSidebar = ({ isDark, isCollapsed }: LayoutSidebarProps) => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { data: update } = useAppUpdate()
  const { data: installed = [] } = useQuery({
    queryKey: ['installed-applications'],
    queryFn: getInstalledApplications,
    retry: false,
  })
  // Remote computers and the own-server exit work through Tailscale; without it the section is noise.
  const remote = installed.some((app) => /tailscale/i.test(app.name))
  return (
    <div className="layout-content__left">
      <div
        className="the-logo"
        data-tauri-drag-region="true"
        style={{ flex: '0 0 76px', height: 76, padding: '0 20px' }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
          <Box style={{ width: 40, height: 40, flex: '0 0 40px' }}>
            <SvgIcon component={isDark ? iconDark : iconLight} inheritViewBox />
          </Box>
          {!isCollapsed && (
            <Typography
              sx={{ fontSize: 23, fontWeight: 700, whiteSpace: 'nowrap' }}
            >
              G Verge
            </Typography>
          )}
        </Box>
      </div>
      <PowerButton compact={isCollapsed} />
      {update && !isCollapsed && (
        <Button
          variant="contained"
          color="warning"
          startIcon={<DownloadRounded />}
          onClick={() => navigate('/preferences')}
          sx={{ mx: 2, mb: 1, whiteSpace: 'nowrap' }}
        >
          Обновить
        </Button>
      )}
      <List className="the-menu">
        <LayoutItem
          to="/"
          icon={[<AppsRounded key="app" />, <AppsRounded key="app-alt" />]}
        >
          Программы
        </LayoutItem>
        <LayoutItem
          to="/sites"
          icon={[
            <LanguageOutlined key="sites" />,
            <LanguageOutlined key="sites-alt" />,
          ]}
        >
          Сайты
        </LayoutItem>
        <LayoutItem
          to="/my-connections"
          icon={[<WifiOutlined key="vpn" />, <WifiOutlined key="vpn-alt" />]}
        >
          Мои VPN
        </LayoutItem>
        {remote && (
          <LayoutItem
            to="/remote-computers"
            icon={[
              <ComputerOutlined key="remote" />,
              <ComputerOutlined key="remote-alt" />,
            ]}
          >
            Удаленные компьютеры
          </LayoutItem>
        )}
        <LayoutItem
          to="/preferences"
          icon={[
            <SettingsOutlined key="settings" />,
            <SettingsOutlined key="settings-alt" />,
          ]}
        >
          Настройки
        </LayoutItem>
        <Box component="details" sx={{ mt: 2 }}>
          <Typography
            component="summary"
            variant="body2"
            noWrap
            title={isCollapsed ? 'Для специалиста' : undefined}
            sx={{
              cursor: 'pointer',
              color: 'text.secondary',
              py: 1,
              px: isCollapsed ? 1 : 3,
            }}
          >
            Для специалиста
          </Typography>
          {!isCollapsed && (
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ display: 'block', px: 3, pb: 1 }}
            >
              Для обычного выбора VPN эти настройки не нужны.
            </Typography>
          )}
          {navItems
            .filter((item) => item.path !== '/')
            .map((item) => (
              <LayoutItem key={item.path} to={item.path} icon={item.icon}>
                {t(item.label)}
              </LayoutItem>
            ))}
          <LayoutItem to="/dashboard" icon={navItems[0].icon}>
            Технический обзор
          </LayoutItem>
        </Box>
      </List>
    </div>
  )
}
